import { readFile, writeFile } from "node:fs/promises";
import { generateOpenApi } from "../src/openapi.ts";

const path = new URL("../../contract/openapi.json", import.meta.url);
const mode = process.argv[2];
const fresh = await generateOpenApi();

if (mode === "write") {
  await writeFile(path, fresh);
  console.log(`wrote ${path.pathname}`);
} else if (mode === "check") {
  const committed = await readFile(path, "utf8").catch(() => "");
  if (committed !== fresh) {
    console.error(
      "spike/contract/openapi.json differs from the spike schemas. Run: just spike-contract"
    );
    process.exit(1);
  }
  console.log("spike/contract/openapi.json is up to date");
} else {
  console.error("usage: contract.ts write|check");
  process.exit(2);
}
