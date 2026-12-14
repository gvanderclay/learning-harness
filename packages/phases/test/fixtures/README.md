# LearnHarness probe prompt fixture

`learnharness-prober.txt` contains the exact bytes returned by
LearnHarness's own `composeInstructions("prober")` at commit
dc4c398d5167865b84b0ccb3ec809eb88bf8f65f, with no prompt overrides.
It is an AGPL-3.0 copy. See `../../prompts/README.md` for the source files
and license.

These examples assume a sibling `../learnharness` checkout.
The fixture was generated from this worktree with this script at
`.scratch/generate-probe-fixture.ts`:

```ts
import { writeFile } from "node:fs/promises";
import { composeInstructions } from "../../learnharness/src/agent/teacher-agent.ts";

await writeFile("packages/phases/test/fixtures/learnharness-prober.txt", composeInstructions("prober"));
```

The generation command was:

```sh
mise exec -- ../learnharness/node_modules/.bin/tsx .scratch/generate-probe-fixture.ts
```

The command exited with code 0. This upstream fixture is retained verbatim,
not regenerated for the probe-only adaptations (`docs/spec.md` §11).
Tests pin its SHA-256, compare unchanged active fragments against it, and
check documented edits separately; they do not depend on a sibling
LearnHarness checkout. The tool fixture below still tests the unchanged
schema and both refusal strings byte for byte.

## Teacher prompt fixture

`learnharness-teacher.txt` contains the exact bytes of LearnHarness's own
`composeInstructions("teacher")` at commit
713377f366771e3e4730e6acd1bc290e0ebc6d6e, with no prompt overrides, generated
from this worktree with `.scratch/generate-teacher-fixture.ts`:

```ts
import { writeFile } from "node:fs/promises";
import { composeInstructions } from "../../learnharness/src/agent/teacher-agent.ts";

await writeFile("packages/phases/test/fixtures/learnharness-teacher.txt", composeInstructions("teacher"));
```

run as `mise exec -- ../learnharness/node_modules/.bin/tsx .scratch/generate-teacher-fixture.ts`
(exit 0). `test/teacher.test.ts` pins its SHA-256 and compares fragments.

## Probe tool serialization fixture

`learnharness-probe-tool.txt` captures the serialized schema and both refusal
content strings from the same LearnHarness commit. It is an AGPL-3.0 copy.
The schema comes from `src/core/contracts/probe.ts`. The refusals come from
executing `probeDoneTool` in `src/agent/tools/probe.ts`, through its real
`serverExecute` and `toToolResult` in `src/agent/tool-execute.ts`.

The pending fixture supplies a dangling quiz call. The concluded fixture
supplies a probe_done call and matching successful result. The executable
generation script is reproduced below. Save it as
`.scratch/review-04/generate-tool-fixture.ts` and run
`mise exec -- node .scratch/review-04/generate-tool-fixture.ts` from this
worktree. Generation exited with code 0. Tests read only the committed
fixture and need no sibling checkout.

```ts
import { writeFile } from "node:fs/promises";
import { probeDoneInputSchema } from "../../../learnharness/src/core/contracts/probe.ts";
import { probeDoneTool } from "../../../learnharness/src/agent/tools/probe.ts";
const input = { assessment: { strands: [{ strand: "s", assessment: "a" }] } };
const pending = [{ id: "m", role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: "q", name: "quiz", arguments: {} }] }];
const concluded = [
 { id: "m", role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", id: "done", name: "probe_done", arguments: input }] },
 { id: "r", role: "toolResult", toolCallId: "done", toolName: "probe_done", isError: false, details: { ok: true } },
];
async function refusal(messages: unknown[]) {
 const tool = probeDoneTool({ chatId: "c", chatStore: { getChat: () => ({ messages }) } as never, deliver: () => {} }).probe_done!;
 const result = await tool.execute("x", input, undefined as never);
 return (result.content[0] as { text: string }).text;
}
const fixture = {
 schema: JSON.stringify(probeDoneInputSchema),
 pending: await refusal(pending),
 concluded: await refusal(concluded),
};
await writeFile("packages/phases/test/fixtures/learnharness-probe-tool.txt", JSON.stringify(fixture, null, 2) + "\n");
```
