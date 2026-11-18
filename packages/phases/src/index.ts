import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentTool, FinishTurn } from "@earendil-works/pi-agent-core";
import type { Message } from "@earendil-works/pi-ai";
import {
  type CallRef,
  completionInputSchema,
  gradedQuestionTools,
  type Mechanics,
  questionStopper,
  questionTools,
} from "@learning-harness/questions";
import {
  conclusionEvidence,
  conclusionRetryMessage,
  learningPhase,
  limitationText,
  type ProbeAssessment,
  type ProbeConcluded,
  type ProbeRefusalDetails,
  type ProbeSuccessDetails,
  type RecordView,
} from "@learning-harness/record";
import { type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import { planBefore, planInitTool } from "./plan.ts";

// biome-ignore lint/performance/noBarrelFile: phases is a root-only public package boundary.
export {
  canonicalMermaid,
  PLAN_INIT_DESCRIPTION,
  PLAN_NODE_IDS_REMINDER,
  type PlanInitDetails,
  type PlanPosition,
  planBefore,
  planInitTool,
  planPosition,
} from "./plan.ts";

export type SlicePhase =
  | { readonly kind: "probe" }
  | {
      readonly kind: "plan" | "teach";
      readonly agent: "teacher";
      readonly conclusion: ProbeConcluded;
    };

/**
 * LearnHarness `src/core/phases.ts` phaseAt3Lh at 713377f: probe until the saved conclusion,
 * plan until the first nodeId-tagged quiz/explain CALL after it (any outcome), then teach.
 * The fold is the record's, so snapshots and discovery agree.
 */
export function phase(view: RecordView): SlicePhase {
  const [conclusion] = view.phaseEvents;
  if (!conclusion) {
    return { kind: "probe" };
  }
  const teaching = learningPhase(view.entries) === "teach";
  return { agent: "teacher", conclusion, kind: teaching ? "teach" : "plan" };
}

export interface PromptParts {
  readonly base: string;
  readonly numberedPhase: readonly {
    readonly name: string;
    readonly text: string;
  }[];
  readonly numberedShared: readonly {
    readonly name: string;
    readonly text: string;
  }[];
}

const FRAGMENT = /^\d+-[\w.-]+\.md$/u;
const REQUIRED_PHASE = ["10-probe-doctrine.md"];
/** The shared appendix without its learner-files fragment: each agent supplies its own variant,
 * composed under the same name so it sorts into the same place. */
const REQUIRED_SHARED = [
  "10-voice.md",
  "15-accuracy.md",
  "16-mental-model.md",
  "20-question-tools.md",
  "25-confidence.md",
  "40-formatting.md",
];
const LEARNER_FILES = "30-learner-files.md";

export function compose(parts: PromptParts): string {
  const ordered = (fragments: PromptParts["numberedPhase"]) =>
    fragments
      .filter(({ name }) => FRAGMENT.test(name))
      .toSorted((left, right) => {
        if (left.name === right.name) {
          return 0;
        }
        return left.name < right.name ? -1 : 1;
      })
      .map(({ text }) => text);
  return [
    parts.base,
    ...ordered(parts.numberedPhase),
    ...ordered(parts.numberedShared),
  ]
    .map((text) => text.trim())
    .filter(Boolean)
    .join("\n\n---\n\n");
}

async function readFragments(
  directory: string,
  required: readonly string[]
): Promise<PromptParts["numberedPhase"]> {
  const names = await readdir(directory);
  for (const name of required) {
    if (!names.includes(name)) {
      throw new Error(
        `Missing required prompt fragment: ${join(directory, name)}`
      );
    }
  }
  return await Promise.all(
    names
      .filter((name) => FRAGMENT.test(name))
      .map(async (name) => ({
        name,
        text: await readFile(join(directory, name), "utf8"),
      }))
  );
}

/** The goal prober: the shared base, its doctrine, then the shared appendix with its own
 * learner-files variant. */
export async function loadLearningProbePrompt(
  directory: string
): Promise<string> {
  const [base, numberedPhase, numberedShared] = await Promise.all([
    readFile(join(directory, "system-prompt.md"), "utf8"),
    readFragments(join(directory, "learning-prober"), REQUIRED_PHASE),
    learningShared(directory, "learning-shared"),
  ]);
  return compose({ base, numberedPhase, numberedShared });
}

/** Owner-approved event-anchored prober; legacy compositions stay independent. */
export async function loadProberV2Prompt(directory: string): Promise<string> {
  return compose({
    base: "",
    numberedPhase: await readFragments(join(directory, "prober-v2"), [
      "00-common.md",
      "10-probing.md",
      "20-sources-and-brief.md",
      "30-question-check.md",
      "40-finishing.md",
    ]),
    numberedShared: [],
  });
}

const REQUIRED_TEACHER = [
  "05-method.md",
  "10-planning.md",
  "20-teaching.md",
  "28-predictions.md",
  "30-question-principles.md",
  "40-jobs.md",
  "50-visuals.md",
];

/** The shared appendix plus one learner-files variant. The prober and the teacher get separate
 * variants because only the teacher has course tools. */
async function learningShared(
  directory: string,
  variant: "learning-shared" | "teacher-shared"
): Promise<PromptParts["numberedShared"]> {
  const [shared, material] = await Promise.all([
    readFragments(join(directory, "shared"), REQUIRED_SHARED),
    readFile(join(directory, variant, LEARNER_FILES), "utf8"),
  ]);
  if (shared.some(({ name }) => name === LEARNER_FILES)) {
    throw new Error(
      `Unexpected shared prompt fragment: ${join(directory, "shared", LEARNER_FILES)}`
    );
  }
  return [...shared, { name: LEARNER_FILES, text: material }];
}

/** LearnHarness composeInstructions("teacher") order at 713377f: base, sorted teacher
 * fragments, sorted shared appendix. 40-jobs keeps only synchronous PDF learner sources;
 * research, interactive demos and 55-images remain unarmed; 50-visuals is awaited. */
/** New-policy prober: the copied baseline doctrine plus the approved source-preparation and
 * exact-question-check additions. Historical sessions keep the baseline composition. */
export async function loadSourceGroundedProbePrompt(
  directory: string,
  evidence = false
): Promise<string> {
  const [base, baseline, grounded, numberedShared] = await Promise.all([
    readFile(join(directory, "system-prompt.md"), "utf8"),
    readFragments(join(directory, "learning-prober"), REQUIRED_PHASE),
    readFragments(join(directory, "source-grounded-prober"), [
      "20-source-grounding.md",
      "25-question-check.md",
    ]),
    learningShared(directory, "learning-shared"),
  ]);
  return compose({
    base,
    numberedPhase: [
      ...baseline,
      ...grounded,
      ...(evidence
        ? await readFragments(join(directory, "completion-prober"), [
            "30-concluding.md",
          ])
        : []),
    ],
    numberedShared,
  });
}

export async function loadPracticePrompt(directory: string): Promise<string> {
  const fragments = await readFragments(join(directory, "practice"), [
    "00-base.md",
    "10-doctrine.md",
    "20-local-material.md",
  ]);
  const shared = await readFragments(
    join(directory, "shared"),
    REQUIRED_SHARED
  );
  return compose({
    base: "",
    numberedPhase: fragments,
    numberedShared: shared.filter(({ name }) =>
      [
        "10-voice.md",
        "15-accuracy.md",
        "16-mental-model.md",
        "40-formatting.md",
      ].includes(name)
    ),
  });
}

export async function loadTeacherPrompt(
  directory: string,
  partial = false
): Promise<string> {
  const [base, numberedPhase, numberedShared] = await Promise.all([
    readFile(join(directory, "system-prompt.md"), "utf8"),
    readFragments(join(directory, "teacher"), REQUIRED_TEACHER),
    learningShared(directory, "teacher-shared"),
  ]);
  return compose({
    base,
    numberedPhase: [
      ...numberedPhase,
      ...(partial
        ? await readFragments(join(directory, "partial-teacher"), [
            "10-limits.md",
          ])
        : []),
    ],
    numberedShared,
  });
}

export interface ProbeGate {
  readonly conclusion: ProbeConcluded | null;
  readonly evidence?: {
    readonly entries: readonly import("@learning-harness/record").TranscriptEntry[];
    readonly mutates: boolean;
  };
  readonly pendingQuestions: number;
  /** Source-grounded runs cannot conclude before an accepted brief; undefined keeps historical
   * sessions exactly as they were. */
  readonly prepared?: boolean;
  readonly source: CallRef;
}

const probeDoneInputSchema = Type.Object({
  assessment: Type.Object(
    {
      strands: Type.Array(
        Type.Object({
          strand: Type.String({
            description:
              "The dependency strand (e.g. 'the derivative as a limit') — a name the plan can hang a node on.",
          }),
          assessment: Type.String({
            description:
              "Where his edge sits on this strand: the floor (what he reliably gets right), the ceiling (where it runs out), " +
              "misconceptions found, and what the lesson should build from.",
          }),
        }),
        {
          minItems: 1,
          description:
            "Every strand the planned lesson will depend on, each with your read of his edge on it.",
        }
      ),
      summary: Type.Optional(
        Type.String({
          description:
            "Optional overall synthesis: his apparent goal and where the teaching should enter.",
        })
      ),
      forLearner: Type.String({
        description:
          'Write to the learner in second person ("you"): a short markdown bullet list scaled to the assessment, roughly one or two bullets per strand. Cover what you have solid, where it got shaky, and what to work on first, which must match where your summary says teaching should enter (without a summary, the strand teaching starts from), not the end goal. Each bullet is one short plain sentence; grouping by strand with short bold labels is fine. No teaching instructions, confidence numbers, floor/ceiling jargon, or words about the probe itself (sampled, probe, questions asked); use the learner\'s own terms, not names you coined.',
      }),
    },
    { description: "The learner assessment — the probe's distilled output." }
  ),
});

export function probeDoneSchema(evidence = false) {
  return evidence
    ? Type.Object({
        ...probeDoneInputSchema.properties,
        completion: Type.Optional(completionInputSchema),
      })
    : probeDoneInputSchema;
}

export interface ProbeDoneInput {
  readonly assessment: ProbeAssessment;
  readonly completion?: unknown;
}

export function conclude(
  input: ProbeDoneInput,
  gate: ProbeGate
): ProbeSuccessDetails | ProbeRefusalDetails {
  if (gate.prepared === false) {
    return {
      ok: false,
      error:
        "No accepted preparation exists for the current target. Commit a source-grounded brief (or record explicit learner narrowing) before concluding; unsupported strands cannot be silently dropped.",
    };
  }
  if (gate.pendingQuestions > 0) {
    return {
      ok: false,
      error:
        "A question is still open — resolve it (or let him answer) before concluding the probe. " +
        "probe_done only fires with no question outstanding.",
    };
  }
  if (gate.conclusion) {
    return {
      ok: false,
      error: "The probe is already concluded — probe_done fires exactly once.",
    };
  }
  const checked = gate.evidence
    ? conclusionEvidence(gate.evidence.entries, input, {
        mutates: gate.evidence.mutates,
      })
    : undefined;
  if (checked && !checked.ok) {
    return {
      ok: false,
      error: conclusionRetryMessage(
        gate.evidence?.entries ?? [],
        input,
        checked.error
      ),
    };
  }
  const completion = checked?.ok ? checked.completion : undefined;
  const assessment =
    completion?.kind === "partial"
      ? {
          ...input.assessment,
          forLearner: `${input.assessment.forLearner ?? ""}\n\nAssessment limits:\n${limitationText(completion)}`,
        }
      : input.assessment;
  return {
    event: {
      ...(completion ? { completion } : {}),
      assessment,
      id: JSON.stringify([
        "probe-concluded",
        gate.source.assistantId,
        gate.source.ordinal,
      ]),
      source: gate.source,
      type: "probe-concluded",
    },
    ok: true,
  };
}

/** LearnHarness 713377f src/core/contracts/probe.ts:94; display wording adapted (spec §11). */
const PROBE_DONE_ACK_TEXT =
  "Assessment recorded — the learner’s starting point is available now and the teacher plans from the full assessment. Say your closing sentence and end your turn; the teaching phase takes over from here.";

/** LearnHarness src/agent/tools/probe.ts description at 713377f; the learner-display sentence is adapted (spec §11). */
const PROBE_DONE_DESCRIPTION =
  "Conclude the probing phase and hand off to the teaching phase. Call this ONCE, when the probe is " +
  "complete: every strand the lesson depends on is bracketed (a floor he reliably gets right AND a " +
  "ceiling where it runs out), and his learning goal is concrete. The input IS the learner assessment — " +
  "one strand per dependency the lesson will rest on, with your read of where his edge sits on it " +
  "(floor, ceiling, misconceptions, what to build from). The learner sees `assessment.forLearner`; " +
  "the teacher plans from the strands and summary. Refused while a question is still open, and after " +
  "the probe is already concluded. After it succeeds, say your closing sentence and end your turn.";

export function probeDoneTool(
  readGate: (rawToolCallId: string) => ProbeGate,
  evidence = false
): AgentTool<TSchema, ProbeSuccessDetails | ProbeRefusalDetails> {
  return {
    description: evidence
      ? `${PROBE_DONE_DESCRIPTION} In this session supply completion saved-answer references. A learner-approved partial assessment is the separate exception: first offer probe_finish_choice for the exact limits, after Begin teaching call probe_done with the same completion and kind: "partial", omitting partialChoice; the server resolves saved approval for these limits; never claim the missing bounds are measured.`
      : PROBE_DONE_DESCRIPTION,
    execute: (toolCallId, input: unknown) => {
      if (!Value.Check(probeDoneSchema(evidence), input)) {
        const error = `Invalid tool input for tool "probe_done":\n${Value.Errors(
          probeDoneSchema(evidence),
          input
        )
          .map(
            (problem) =>
              `- ${evidence ? `${problem.instancePath || "/"} ` : ""}${problem.message}`
          )
          .join("\n")}`;
        return Promise.resolve({
          content: [{ text: error, type: "text" }],
          details: { error, ok: false },
          isError: true,
        });
      }
      const details = conclude(input, readGate(toolCallId));
      return Promise.resolve({
        content: [
          {
            text: details.ok ? PROBE_DONE_ACK_TEXT : JSON.stringify(details),
            type: "text",
          },
        ],
        details,
      });
    },
    executionMode: "sequential",
    label: "probe_done",
    name: "probe_done",
    parameters: probeDoneSchema(evidence),
  };
}

/** Approved prober-v2/tool-text.md text only; never mutate the shared declarations. */
const PROBER_V2_TEXT: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  probe: {
    description:
      "Pose a choice diagnostic; submission reveals the grade, key and explanation.",
    supportReceipt: "Exact standalone supportReceipt from acceptance.",
  },
  recall: {
    description:
      "Pose free recall; submission reveals the committed answer for comparison.",
    supportReceipt: "Exact standalone supportReceipt from acceptance.",
  },
  ask_user_question: {
    description:
      "Ask an ungraded scope, preference or clarification question; fixed gap/finish consent uses its own tool.",
    question: "—",
    details: "Extra context under the question.",
    options:
      "Omit for free text; Other is automatic; put a recommended option first with (Recommended).",
    "options[].label": "—",
    "options[].value": "Stable value; defaults to the label.",
    "options[].description": "Extra detail below the choice.",
    multiSelect: "True to allow multiple selections.",
  },
  probe_prepare: {
    description:
      "Save criteria, report a gap or reopen a changed goal; creates no card.",
    action:
      "commit: targetRevision, brief {goal, anchors, criteria, coverage}; report_gap: targetRevision, scope, priorAnchors; reopen: targetRevision, goal, anchor.",
    targetRevision: "Current saved target revision.",
    expectedRevision: "Alias for targetRevision; both, if supplied, agree.",
    predecessor:
      "null initially; current or its bN handle replaces the brief and voids earlier answer evidence even with reused criterion ids.",
    brief: "—",
    "brief.goal": "—",
    "brief.anchors":
      "Saved learner handles: goal message, answered clarification or chosen lab snapshot.",
    "brief.criteria": "—",
    "brief.criteria[].id": "Stable local criterion id.",
    "brief.criteria[].ability": "Ability/subject to diagnose.",
    "brief.criteria[].expectation":
      "Observable performance illustrating the ability.",
    "brief.criteria[].mode": "—",
    "brief.criteria[].evidence":
      "Sourced criterion support; source-reference objects.",
    "brief.criteria[].consent":
      "Saved cN or consented gN reference for general practice.",
    "brief.criteria[].consentScope": "Legacy exact scope; prefer consent.",
    "brief.coverage": "—",
    "brief.coverage.supported": "Supported parts of the goal.",
    "brief.coverage.gaps": "Parts lacking support.",
    "brief.coverage.notes": "Qualifications or unresolved uncertainty.",
    scope: "report_gap: exact uncovered scope.",
    priorAnchors:
      "report_gap: earlier source/discovery handles; empty only after saved proof of no accessible folders.",
    criterionIds:
      "report_gap: affected current criterion ids; omit uncommitted ids.",
    note: "report_gap: bounded findings and pages read.",
    goal: "reopen: learner's changed goal.",
    anchor: "reopen: learner handle that changed the goal.",
    anchors: "Omit unused compatibility field.",
    reason: "Omit unused compatibility field.",
  },
  probe_source_gap: {
    description:
      "Offer the fixed source-gap card for a saved report; its exact general-practice answer can authorize that scope.",
    targetRevision: "Current saved target revision.",
    gapId: "Standalone gapId from report_gap, not its gN label.",
  },
  probe_question_check: {
    description:
      "Check a diagnostic and private answer before publication; accept returns a receipt, reject/uncertain creates no card.",
    targetRevision: "Current saved target revision.",
    expectedRevision: "Alias for targetRevision; both, if supplied, agree.",
    briefId: "current, bN or canonical diagnostic brief id.",
    criterionId: "—",
    tool: "—",
    evidence:
      'Omit to reuse support; or mix criterion-local 1-based positions and source objects, e.g. [1, {handle: "s2", lineStart: 4, lineEnd: 8}].',
  },
  probe_finish_choice: {
    description:
      "Offer the fixed partial-assessment choice from the proposed assessment and limits.",
  },
  probe_done: {
    description:
      "Save the assessment and hand off to teaching under the finishing rule.",
  },
  session_state: {
    description:
      "Returns the current saved state of this session as data: target revision, current brief and its accepted support, unused receipts, consents, answered-question status, saved handles, plan and position. Call it when you are unsure which handle, receipt or brief is current. It changes nothing.",
  },
  pdf: {
    description:
      "Read a permitted PDF via an awaited reader for a page-cited brief; visual reading needs image support.",
    path: "Home-relative or absolute PDF path inside allowed folders.",
    question: "Extraction need and context; reader sees no other lesson text.",
  },
  web_search: {
    description: "Search for web leads: titles, URLs and descriptions.",
    query: "—",
    limit: "Requested result count.",
  },
  web_fetch: {
    description:
      "Fetch a public HTTP(S) page as a saved title, URL and Markdown snapshot.",
    url: "—",
  },
};
const PROBER_V2_SHARED: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  choice: {
    question: "—",
    details: "Extra context under the question.",
    options: "Option objects; the app adds don't-know.",
    "options[].label": "—",
    "options[].value": "Stable value; defaults to the label.",
    multiSelect: "True when every correct option must be selected.",
    explanation:
      "Reasoning revealed after submission; write before committing correctAnswer.",
    correctAnswer:
      "Correct option value, or multi-select values array; exact-set grading.",
  },
  recall: {
    question: "—",
    details: "Extra context under the question.",
    correctAnswer:
      "Full answer with reasoning, committed before publication and revealed on submission; judge recall against this unchanged text.",
  },
  "source reference": {
    handle: "—",
    lineStart:
      "Local text: inclusive 1-based file start line in the saved read window.",
    lineEnd:
      "Local text: inclusive 1-based file end line, paired with lineStart.",
    start: "Legacy UTF-16 start offset; prefer lineStart/lineEnd.",
    end: "Legacy half-open UTF-16 end offset; pair with start, not line fields.",
    page: "PDF page, 1-based.",
    quote: "PDF: exact saved code-verified quote.",
    view: "Web: page for saved Markdown, sections for heading subtrees.",
    headings: "—",
    "headings[].heading": "Exact saved heading text.",
    "headings[].occurrence": "1-based duplicate-heading occurrence; default 1.",
  },
  assessment: {
    assessment: "—",
    "assessment.strands": "Dependencies the lesson needs.",
    "assessment.strands[].strand": "—",
    "assessment.strands[].assessment":
      "Demonstrated floor, ceiling, misconceptions and teaching entry point.",
    "assessment.summary": "Goal and where teaching should enter.",
    "assessment.forLearner":
      "Second-person Markdown bullets, roughly one or two per strand, one short sentence each: what you hold, where shaky, what comes first at the teaching entry; learner's terms, without teaching directions, confidence numbers, floor/ceiling or probe commentary.",
  },
  completion: {
    completion: "—",
    "completion.version": "—",
    "completion.targetRevision": "Current saved target revision.",
    "completion.briefId": "current, bN or canonical diagnostic brief id.",
    "completion.kind":
      "Complete for measured brackets; partial for the fixed limits-choice path.",
    "completion.strands": "One row per assessment strand index.",
    "completion.strands[].strandIndex":
      "Zero-based index into assessment.strands.",
    "completion.strands[].criterionId":
      "Current criterion represented by this strand.",
    "completion.strands[].floor":
      "Saved qN correct, not-don't-know answers; [] for an unmeasured partial side.",
    "completion.strands[].ceiling":
      "Saved qN wrong/don't-know answers; [] for an unmeasured partial side.",
    "completion.omittedCriteria":
      "Only current criteria absent from all strands.",
    "completion.omittedCriteria[].criterionId": "—",
    "completion.omittedCriteria[].reason":
      "Why this criterion remains unassessed.",
    "completion.partialChoice":
      "Omit; approval comes from the latest fixed saved choice.",
  },
};

interface DescribedSchema extends TSchema {
  description?: string;
  items?: DescribedSchema;
  properties?: Record<string, DescribedSchema>;
  [key: string]: unknown;
}
function describedSchema(
  schema: TSchema,
  fields: Readonly<Record<string, string>>
): TSchema {
  const visit = (
    node: DescribedSchema,
    path: string,
    describe = true
  ): DescribedSchema => {
    const { description: _description, properties, items, ...rest } = node;
    const text = describe ? fields[path] : undefined;
    const copy = {
      ...rest,
      ...(text && text !== "—" ? { description: text } : {}),
    } as DescribedSchema;
    if (properties) {
      copy.properties = Object.fromEntries(
        Object.entries(properties).map(([name, child]) => [
          name,
          visit(child, path ? `${path}.${name}` : name),
        ])
      );
    }
    if (items) {
      copy.items = visit(items, `${path}[]`);
    }
    for (const key of ["anyOf", "oneOf", "allOf"]) {
      if (Array.isArray(node[key])) {
        copy[key] = (node[key] as DescribedSchema[]).map((child) =>
          visit(child, path, false)
        );
      }
    }
    return copy;
  };
  return visit(schema as DescribedSchema, "");
}

/** Select only on the stamped prober path; schemas, execution and roster remain unchanged. */
export function proberV2Tools(
  tools: readonly AgentTool<TSchema>[],
  mechanics: Mechanics,
  mixedCourse = false
): readonly AgentTool<TSchema>[] {
  const block = (name: string) => PROBER_V2_SHARED[name] ?? {};
  const source = (prefix: string) =>
    Object.fromEntries(
      Object.entries(block("source reference")).map(([key, value]) => [
        `${prefix}.${key}`,
        value,
      ])
    );
  const choiceKey = mixedCourse
    ? "Choice: exact option value(s). Recall: full committed correct response, never displayed on the card."
    : (block("recall").correctAnswer ?? "");
  return tools.map((tool) => {
    const own = PROBER_V2_TEXT[tool.name];
    if (!own) {
      return tool;
    }
    const { description, ...fields } = own;
    const shared: Record<string, Readonly<Record<string, string>>> = {
      probe: block("choice"),
      recall: block("recall"),
      probe_question_check: {
        ...block("choice"),
        ...(mixedCourse || mechanics === "recall"
          ? { correctAnswer: choiceKey }
          : {}),
        ...source("evidence[]"),
      },
      probe_prepare: source("brief.criteria[].evidence[]"),
      probe_done: { ...block("assessment"), ...block("completion") },
      probe_finish_choice: { ...block("assessment"), ...block("completion") },
    };
    return {
      ...tool,
      description: description ?? tool.description,
      parameters: describedSchema(tool.parameters, {
        ...shared[tool.name],
        ...fields,
      }),
    };
  });
}

export interface PhaseTurn {
  readonly finishTurn: FinishTurn;
  readonly kind: "probe" | "teacher" | "practice";
  readonly systemPrompt: string;
  readonly tools: readonly AgentTool<TSchema>[];
}
/** Kept for existing callers; a probe turn is one kind of phase turn. */
export type ProbeTurn = PhaseTurn;

/**
 * `fileTools` are the learner-file tools, placed between the question tools and `probe_done` as
 * in LearnHarness createProberTools at 713377f.
 */
export function probeTurn(
  prompt: string,
  mechanics: Mechanics,
  readGate: (id: string) => ProbeGate,
  fileTools: readonly AgentTool<TSchema>[] = []
): PhaseTurn {
  return {
    finishTurn: questionStopper(),
    kind: "probe",
    systemPrompt: prompt,
    tools: [...questionTools(mechanics), ...fileTools, probeDoneTool(readGate)],
  };
}

/**
 * Source-grounded composition: the session selects whether to offer the prepared roster.
 * Layout-stamped probers always offer it; admission still requires an accepted brief.
 * prepareTools are the session-owned preparation, checking and gap tools.
 */
export function sourceGroundedProbeTurn(
  prompt: string,
  mechanics: Mechanics,
  readGate: (id: string) => ProbeGate,
  prepareTools: readonly AgentTool<TSchema>[],
  fileTools: readonly AgentTool<TSchema>[],
  offerPrepared: boolean,
  evidence = false,
  mixedCourse = false
): PhaseTurn {
  const askOnly = questionTools(mechanics).filter(
    (tool) => tool.name === "ask_user_question"
  );
  return {
    finishTurn: questionStopper(),
    kind: "probe",
    systemPrompt: prompt,
    tools: [
      ...(offerPrepared ? gradedQuestionTools(mechanics) : []),
      ...(offerPrepared && mixedCourse ? gradedQuestionTools("recall") : []),
      ...askOnly,
      ...prepareTools,
      ...fileTools,
      ...(offerPrepared ? [probeDoneTool(readGate, evidence)] : []),
    ],
  };
}

/**
 * A fresh teacher over the same transcript (LearnHarness createTeacherTools at 713377f):
 * the mechanic's quiz or explain with a validated nodeId, ask_user_question and plan_init.
 * Upstream's read/ls/find/grep are added by the session from `@learning-harness/sources`;
 * pdf and the awaited visual maker are added by Session; show_image and background jobs remain omitted.
 * `nodeIds` reads the map active for the executing batch.
 */
export function teacherTurn(
  prompt: string,
  mechanics: Mechanics,
  nodeIds: () => readonly string[],
  mixedCourse = false
): PhaseTurn {
  return {
    finishTurn: questionStopper(),
    kind: "teacher",
    systemPrompt: prompt,
    tools: [
      ...questionTools(mechanics, { nodeIds }, mixedCourse),
      planInitTool(),
    ],
  };
}

/** Node ids of the map saved before the given assistant message. */
export function nodeIdsBefore(
  view: RecordView,
  assistantId: string
): readonly string[] {
  return planBefore(view, assistantId)?.tree.nodes.map((node) => node.id) ?? [];
}

/** Project the saved transcript. The teacher plans from the same private transcript as the
 * prober, including accepted preparation and checker results; public history/stream/snapshot
 * projection is a separate boundary. */
export function projectHistory(
  view: Pick<RecordView, "entries">
): readonly Message[] {
  return view.entries.flatMap((entry): Message[] => {
    switch (entry.kind) {
      case "user":
        return [entry.message];
      case "assistant":
        return [entry.message];
      case "tool":
        return [entry.message];
      case "probe-handoff":
        return [
          {
            content: [{ text: entry.content, type: "text" }],
            role: "user",
            timestamp: entry.timestamp,
          },
        ];
      default: {
        const exhaustive: never = entry;
        return exhaustive;
      }
    }
  });
}

export interface TeacherHandoff {
  readonly conclusion: ProbeConcluded;
  readonly markerId: string;
  readonly messages: readonly Message[];
  readonly phase: "plan" | "teach";
  readonly target: "teacher";
}

export function teacherHandoff(view: RecordView): TeacherHandoff | null {
  const current = phase(view);
  if (current.kind === "probe" || view.turn.kind === "unfinished") {
    return null;
  }
  const marker = view.entries.find(
    (entry) =>
      entry.kind === "probe-handoff" &&
      entry.conclusionId === current.conclusion.id
  );
  if (!marker) {
    return null;
  }
  return {
    conclusion: current.conclusion,
    markerId: marker.id,
    messages: projectHistory(view),
    phase: current.kind,
    target: "teacher",
  };
}
