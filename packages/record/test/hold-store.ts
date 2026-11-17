import { join } from "node:path";
import { openStore } from "../src/index.ts";

const [labs] = process.argv.slice(2);
if (labs) {
  await openStore(labs, join(labs, "../learning"));
  process.stdout.write("held\n");
  setInterval(() => undefined, 60_000);
}
