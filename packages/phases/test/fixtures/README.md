# LearnHarness probe prompt fixture

`learnharness-prober.txt` contains the exact bytes returned by
LearnHarness's own `composeInstructions("prober")` at commit
dc4c398d5167865b84b0ccb3ec809eb88bf8f65f, with no prompt overrides.
It is an AGPL-3.0 copy. See `../../prompts/README.md` for the source files
and license.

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

The command exited with code 0. The parity test compares UTF-8 bytes against
this file, so it does not depend on a sibling LearnHarness checkout.
