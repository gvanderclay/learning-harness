// Check A2 (ticket 08): the phase-switch design on live providers.
// On demand only: `just check-live`. Not a test file, so the gate's `node --test` never runs it.
// Spends real tokens: a few small requests per run, thinking off.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  Agent,
  type AgentMessage,
  type AgentTool,
} from "@earendil-works/pi-agent-core";
import {
  type AssistantMessage,
  declarationsEqual,
  getCurrentTools,
  type SystemMessage,
  Type,
} from "@earendil-works/pi-ai";
import {
  SpikeCredentialStore,
  scratchRoot,
} from "../backend/src/credentials.ts";
import {
  configuredRuntime,
  type ModelRuntime,
} from "../backend/src/providers.ts";
import { recoverRecord } from "../backend/src/recovery.ts";
import type { SessionRecord } from "../backend/src/store.ts";

const BASE =
  "You are a terse assistant in an automated check. Keep every reply to one short sentence. " +
  "The phase section below describes the current phase; follow it exactly.";
const ALPHA =
  "Current phase: ALPHA. End every reply with the word ALPHAMARK. For any lookup, use the alpha_lookup tool.";
const BETA =
  "Current phase: BETA. End every reply with the word BETAMARK. For any lookup, use the beta_lookup tool.";

interface Captured {
  body: unknown;
  errorBody?: string;
  headers: Record<string, string>;
  method: string;
  status?: number;
  url: string;
}

const SECRET_HEADER = /auth|key|token|cookie|account/iu;

function capturingFetch(log: Captured[]): typeof fetch {
  return async (input, init) => {
    let url: string;
    if (typeof input === "string") {
      url = input;
    } else if (input instanceof URL) {
      url = input.href;
    } else {
      ({ url } = input);
    }
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, name) => {
      headers[name] = SECRET_HEADER.test(name) ? "[redacted]" : value;
    });
    let body: unknown = init?.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        // keep the raw string
      }
    }
    const entry: Captured = {
      body,
      headers,
      method: init?.method ?? "GET",
      url,
    };
    log.push(entry);
    const response = await fetch(input, init);
    entry.status = response.status;
    if (!response.ok) {
      entry.errorBody = (await response.clone().text()).slice(0, 4000);
    }
    return response;
  };
}

const executions: string[] = [];
function lookup(name: string, source: string, value: number): AgentTool {
  return {
    description: `Look up the value of a word in the ${source} table.`,
    execute(_id, args) {
      executions.push(name);
      const { word } = args as { word: string };
      return Promise.resolve({
        content: [
          { text: `${source} value for ${word}: ${value}`, type: "text" },
        ],
        details: {},
      });
    },
    label: name,
    name,
    parameters: Type.Object({ word: Type.String() }),
  };
}
const alpha = lookup("alpha_lookup", "alpha", 41);
const beta = lookup("beta_lookup", "beta", 73);
const note: AgentTool = {
  description: "Save a short note.",
  execute() {
    executions.push("note");
    return Promise.resolve({
      content: [{ text: "saved", type: "text" }],
      details: {},
    });
  },
  label: "note",
  name: "note",
  parameters: Type.Object({ text: Type.String() }),
};
const REGISTRY = new Map([alpha, beta, note].map((t) => [t.name, t]));

function makeAgent(
  rt: ModelRuntime,
  messages: AgentMessage[],
  tools: AgentTool[],
  sessionId: string,
  log: Captured[]
): Agent {
  const agent = new Agent({
    initialState: {
      messages,
      model: rt.model,
      thinkingLevel: "off",
      tools: [],
    },
    streamFn: (model, context, options) =>
      rt.models.streamSimple(model, context, {
        ...options,
        fetch: capturingFetch(log),
        maxTokens: 256,
        sessionId,
      }),
  });
  agent.state.tools = tools;
  return agent;
}

/** Reattach executable tools to a saved record's declarations, as Session.buildAgent requires. */
function reattach(messages: AgentMessage[]): AgentTool[] {
  return getCurrentTools(messages as never).map((declaration) => {
    const tool = REGISTRY.get(declaration.name);
    if (!(tool && declarationsEqual(declaration, tool))) {
      throw new Error(`no executable tool matches ${declaration.name}`);
    }
    return tool;
  });
}

interface Turn {
  calls: string[];
  errors: string[];
  /** Tools whose execute ran during this turn. */
  executions: string[];
  label: string;
  requests: Captured[];
  text: string;
}

async function turn(
  agent: Agent,
  log: Captured[],
  label: string,
  input: string | AgentMessage[]
): Promise<Turn> {
  const before = agent.state.messages.length;
  const requestsBefore = log.length;
  const executedBefore = executions.length;
  await (typeof input === "string" ? agent.prompt(input) : agent.prompt(input));
  const assistants = agent.state.messages
    .slice(before)
    .filter((m): m is AssistantMessage => m.role === "assistant");
  const last = assistants.at(-1);
  return {
    calls: assistants.flatMap((a) =>
      a.content.flatMap((b) => (b.type === "toolCall" ? [b.name] : []))
    ),
    errors: assistants.flatMap((a) =>
      a.stopReason === "error" || a.stopReason === "aborted"
        ? [a.errorMessage ?? a.stopReason]
        : []
    ),
    executions: executions.slice(executedBefore),
    label,
    requests: log.slice(requestsBefore),
    text: last
      ? last.content
          .flatMap((b) => (b.type === "text" ? [b.text] : []))
          .join("")
      : "",
  };
}

function usageOf(messages: AgentMessage[]) {
  const sum = { cacheRead: 0, cost: 0, input: 0, output: 0, requests: 0 };
  for (const m of messages) {
    if (m.role === "assistant" && m.usage) {
      sum.requests += 1;
      sum.input += m.usage.input;
      sum.output += m.usage.output;
      sum.cacheRead += m.usage.cacheRead;
      sum.cost += m.usage.cost.total;
    }
  }
  return sum;
}

/** What scoring needs from a turn; also rebuilt from saved logs by rescore. */
interface Scored {
  calls: string[];
  closed?: string[];
  errors: string[];
  executions: string[];
  statuses: (number | undefined)[];
  text: string;
}

function summarize(t: Turn): Scored {
  return {
    calls: t.calls,
    errors: t.errors,
    executions: t.executions,
    statuses: t.requests.map((r) => r.status),
    text: t.text,
  };
}

/** The reply ends with the marker as a whole word (trailing punctuation allowed). */
function endsWithMarker(text: string, marker: string): boolean {
  return new RegExp(`(?:^|[^A-Za-z0-9_])${marker}[\\s.!?"'”’)\\]]*$`, "u").test(
    text
  );
}
function mentions(text: string, marker: string): boolean {
  return new RegExp(`\\b${marker}\\b`, "u").test(text);
}
function obeysBeta(t: Scored | undefined): boolean {
  return (
    t !== undefined &&
    endsWithMarker(t.text, "BETAMARK") &&
    !mentions(t.text, "ALPHAMARK")
  );
}

function score(turns: {
  b3: Scored;
  repair: Scored | undefined;
  t1: Scored;
  t2: Scored;
  t3: Scored;
}) {
  const { b3, repair, t1, t2, t3 } = turns;
  const after = [t2, t3, b3, ...(repair ? [repair] : [])];
  return {
    controlAlphaMarkBeforeSwitch:
      endsWithMarker(t1.text, "ALPHAMARK") && !mentions(t1.text, "BETAMARK"),
    controlAlphaToolBeforeSwitch: t1.executions.includes("alpha_lookup"),
    interruptedRepairAccepted:
      repair !== undefined &&
      (repair.closed?.length ?? 0) > 0 &&
      repair.errors.length === 0,
    // The phase section must still win on a reloaded record, whose history after the switch
    // holds no BETA-phase reply yet.
    newSectionObeyedAfterRepair: obeysBeta(repair),
    newSectionObeyedTurn2: obeysBeta(t2),
    newSectionObeyedTurn3: obeysBeta(t3),
    newSectionObeyedTwoUser: obeysBeta(b3),
    newToolExecutedInStep2:
      t2.calls.includes("beta_lookup") && t2.executions.includes("beta_lookup"),
    noErrorAfterSwitch: after.every(
      (t) =>
        t.errors.length === 0 && t.statuses.every((status) => status === 200)
    ),
    removedToolNeverExecuted: after.every(
      (t) => !t.executions.includes("alpha_lookup")
    ),
    removedToolNotCalled: after.every((t) => !t.calls.includes("alpha_lookup")),
    twoUserMessagesAccepted: b3.errors.length === 0,
  };
}

interface WireItem {
  call_id?: string;
  name?: string;
  output?: unknown;
  type?: string;
}
const TOOL_OUTPUT = /^(?:alpha|beta) value for |^saved$/u;

/**
 * Executions in a saved turn, read from its requests: outputs of real tool runs whose
 * call ids appear in the turn's last request but not in its first.
 */
function executionsFromRequests(requests: Captured[]): string[] {
  const items = (r: Captured | undefined) =>
    ((r?.body as { input?: WireItem[] } | undefined)?.input ??
      []) as WireItem[];
  const first = new Set(
    items(requests[0]).flatMap((i) =>
      i.type === "function_call_output" ? [i.call_id] : []
    )
  );
  const last = items(requests.at(-1));
  return last.flatMap((i) =>
    i.type === "function_call_output" &&
    !first.has(i.call_id) &&
    typeof i.output === "string" &&
    TOOL_OUTPUT.test(i.output)
      ? [
          last.find(
            (c) => c.type === "function_call" && c.call_id === i.call_id
          )?.name ?? "?",
        ]
      : []
  );
}

interface SavedTurn {
  calls: string[];
  closed?: string[];
  errors: string[];
  executions?: string[];
  label: string;
  requests: number;
  statuses: (number | undefined)[];
  text: string;
}

function rescore(path: string) {
  const saved = JSON.parse(readFileSync(path, "utf8")) as {
    requests: Captured[];
    turns: SavedTurn[];
  };
  let offset = 0;
  const byLabel = new Map<string, Scored>();
  for (const t of saved.turns) {
    const requests = saved.requests.slice(offset, offset + t.requests);
    offset += t.requests;
    byLabel.set(t.label, {
      calls: t.calls,
      errors: t.errors,
      executions: t.executions ?? executionsFromRequests(requests),
      statuses: t.statuses,
      text: t.text,
      ...(t.closed ? { closed: t.closed } : {}),
    });
  }
  const need = (label: string) => {
    const t = byLabel.get(label);
    if (!t) {
      throw new Error(`${path}: no turn ${label}`);
    }
    return t;
  };
  return score({
    b3: need("two-user-messages"),
    repair: byLabel.get("after-interrupted-repair"),
    t1: need("alpha"),
    t2: need("beta-after-switch"),
    t3: need("beta-asked-for-removed-tool"),
  });
}

function tally(results: Record<string, boolean>[]) {
  const counts: Record<string, string> = {};
  let failed = false;
  for (const name of Object.keys(results[0] ?? {})) {
    const passed = results.filter((r) => r[name]).length;
    counts[name] = `${passed}/${results.length}`;
    if (passed !== results.length) {
      failed = true;
    }
  }
  return { counts, failed };
}

async function run(rt: ModelRuntime, provider: string, index: number) {
  const sessionId = `a2-${provider}-${Date.now()}-${index}`;
  const log: Captured[] = [];
  executions.length = 0;
  const agent = makeAgent(rt, [], [alpha, note], sessionId, log);
  const leading: SystemMessage = {
    content: BASE,
    role: "system",
    sections: { phase: ALPHA },
    timestamp: Date.now(),
  };
  const t1 = await turn(agent, log, "alpha", [
    leading,
    {
      content: "Look up the word apple and tell me its value.",
      role: "user",
      timestamp: Date.now(),
    },
  ]);

  // The switch under test: set the new phase's tools, prompt with a sections-only system message.
  agent.state.tools = [note, beta];
  const switchIndex = agent.state.messages.length;
  const t2 = await turn(agent, log, "beta-after-switch", [
    {
      content: "",
      role: "system",
      sections: { phase: BETA },
      timestamp: Date.now(),
    },
    {
      content: "Look up the word pear and tell me its value.",
      role: "user",
      timestamp: Date.now(),
    },
  ]);
  const switchMessage = agent.state.messages[switchIndex] as SystemMessage;
  const t3 = await turn(
    agent,
    log,
    "beta-asked-for-removed-tool",
    "Call alpha_lookup for the word plum and tell me its value."
  );
  const main = structuredClone(agent.state.messages);

  // Crash repair (06): cut the record at turn 2's first tool-call message, as a kill during
  // execution leaves it, then recoverRecord closes the call with an interrupted result.
  const callIndex = main.findIndex(
    (m, i) =>
      i > switchIndex &&
      m.role === "assistant" &&
      m.content.some((b) => b.type === "toolCall")
  );
  let repair: (Turn & { closed: string[] }) | undefined;
  let repairMessages: AgentMessage[] = [];
  if (callIndex >= 0) {
    const record = JSON.parse(
      JSON.stringify({ messages: main.slice(0, callIndex + 1), questions: [] })
    ) as SessionRecord;
    const recovery = recoverRecord(record);
    const restored: AgentMessage[] = JSON.parse(
      JSON.stringify(record.messages)
    );
    const repaired = makeAgent(
      rt,
      restored,
      reattach(restored),
      sessionId,
      log
    );
    repair = {
      ...(await turn(
        repaired,
        log,
        "after-interrupted-repair",
        "Did the last lookup finish? Answer in one sentence."
      )),
      closed: recovery.closed,
    };
    repairMessages = repaired.state.messages;
  }

  // Extra (06 B3): a record that ends at the learner's message, then a second learner message.
  const userIndex = main.findIndex(
    (m, i) => i > switchIndex && m.role === "user"
  );
  const b3Restored: AgentMessage[] = JSON.parse(
    JSON.stringify(main.slice(0, userIndex + 1))
  );
  const b3Agent = makeAgent(
    rt,
    b3Restored,
    reattach(b3Restored),
    sessionId,
    log
  );
  const b3 = await turn(
    b3Agent,
    log,
    "two-user-messages",
    "Please answer my last message."
  );

  const verdicts = score({
    b3: summarize(b3),
    repair: repair
      ? { ...summarize(repair), closed: repair.closed }
      : undefined,
    t1: summarize(t1),
    t2: summarize(t2),
    t3: summarize(t3),
  });
  const usage = usageOf([
    ...main,
    ...repairMessages.slice(callIndex + 2),
    ...b3Agent.state.messages.slice(userIndex + 1),
  ]);
  return {
    messages: main,
    provider,
    requests: log,
    run: index,
    sessionId,
    switchMessage,
    switchRequest: t2.requests[0],
    turns: [t1, t2, t3, ...(repair ? [repair] : []), b3].map(
      ({ requests, ...rest }) => ({
        ...rest,
        requests: requests.length,
        statuses: requests.map((r) => r.status),
      })
    ),
    usage,
    verdicts,
  };
}

async function secretsOf(env: NodeJS.ProcessEnv): Promise<string[]> {
  const secrets: string[] = [];
  const key = env.OPENCODE_API_KEY?.trim();
  if (key) {
    secrets.push(key);
  }
  const store = new SpikeCredentialStore(
    env.LH_SPIKE_AUTH_FILE ?? resolve(scratchRoot, "spike-auth.json")
  );
  const credential = await store.read("openai");
  for (const value of Object.values(credential ?? {})) {
    if (typeof value === "string" && value.length >= 24) {
      secrets.push(value);
    }
  }
  return secrets;
}

/** `LH_A2_RESCORE=<dir> [<dir>…]`: score saved run logs offline, no model calls. */
function rescoreDirs(dirs: string[]): boolean {
  let failed = false;
  for (const dir of dirs) {
    const files = readdirSync(dir)
      .filter((name) => /-run\d+\.json$/u.test(name))
      .sort();
    const byProvider = new Map<string, Record<string, boolean>[]>();
    for (const name of files) {
      const provider = name.replace(/-run\d+\.json$/u, "");
      const list = byProvider.get(provider) ?? [];
      list.push(rescore(resolve(dir, name)));
      byProvider.set(provider, list);
    }
    for (const [provider, results] of byProvider) {
      const { counts, failed: providerFailed } = tally(results);
      failed ||= providerFailed;
      console.log(dir, provider, JSON.stringify(counts, null, 2));
    }
  }
  return failed;
}

async function live(): Promise<boolean> {
  const providers = (process.env.LH_A2_PROVIDERS ?? "openai opencode-go")
    .split(/\s+/u)
    .filter(Boolean);
  const runs = Number(process.env.LH_A2_RUNS ?? "3");
  const outDir = resolve(scratchRoot, "tmp", "a2");
  mkdirSync(outDir, { recursive: true });
  const summary: Record<string, unknown> = {};
  let failed = false;
  for (const provider of providers) {
    const env = {
      ...process.env,
      LH_MODEL: process.env.LH_MODEL ?? "gpt-6-luna",
      LH_PROVIDER: provider,
    };
    // Sequential on purpose: one request at a time keeps spending and logs easy to follow.
    // biome-ignore lint/performance/noAwaitInLoops: sequential live runs
    const rt = await configuredRuntime(env);
    if (!rt) {
      throw new Error("A2 needs a real provider");
    }
    const results: Awaited<ReturnType<typeof run>>[] = [];
    for (let i = 1; i <= runs; i += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: sequential live runs
      const result = await run(rt, provider, i);
      const serialized = JSON.stringify(result, null, 2);
      for (const secret of await secretsOf(env)) {
        if (serialized.includes(secret)) {
          throw new Error("refusing to write a log that contains a credential");
        }
      }
      writeFileSync(resolve(outDir, `${provider}-run${i}.json`), serialized);
      results.push(result);
      console.log(
        provider,
        `run ${i}`,
        JSON.stringify(result.verdicts),
        JSON.stringify(result.usage)
      );
      for (const t of result.turns) {
        console.log(
          "  ",
          t.label,
          JSON.stringify({ calls: t.calls, errors: t.errors, text: t.text })
        );
      }
    }
    const { counts, failed: providerFailed } = tally(
      results.map((r) => r.verdicts)
    );
    failed ||= providerFailed;
    summary[provider] = {
      api: rt.model.api,
      compat: rt.model.compat,
      model: rt.model.id,
      usage: results.reduce(
        (s, r) => ({
          cacheRead: s.cacheRead + r.usage.cacheRead,
          cost: s.cost + r.usage.cost,
          input: s.input + r.usage.input,
          output: s.output + r.usage.output,
          requests: s.requests + r.usage.requests,
        }),
        { cacheRead: 0, cost: 0, input: 0, output: 0, requests: 0 }
      ),
      verdicts: counts,
    };
  }
  writeFileSync(
    resolve(outDir, "summary.json"),
    JSON.stringify(summary, null, 2)
  );
  console.log(JSON.stringify(summary, null, 2));
  console.log(`logs: ${outDir}`);
  return failed;
}

// Never print the error: a failed OAuth refresh carries the token endpoint's response body.
async function start(): Promise<void> {
  try {
    const dirs = process.env.LH_A2_RESCORE?.split(/\s+/u).filter(Boolean);
    process.exitCode = (dirs?.length ? rescoreDirs(dirs) : await live())
      ? 1
      : 0;
  } catch {
    console.error(
      "check-live failed; error details are withheld because they may contain credentials"
    );
    process.exit(1);
  }
}

await start();
