import { openStore } from "../src/index.ts";

const [labs] = process.argv.slice(2);
if (labs) {
  await openStore(labs);
  process.stdout.write("held\n");
  setInterval(() => undefined, 60_000);
}
