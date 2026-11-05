import { unlock } from "../src/unlock.ts";

try {
  console.log(await unlock());
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Could not unlock credentials"
  );
  process.exitCode = 1;
}
