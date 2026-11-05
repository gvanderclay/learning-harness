import { checkLive, liveRuntime } from "../src/check-live.ts";

if (!(await checkLive(liveRuntime, console.log, console.error))) {
  process.exitCode = 1;
}
