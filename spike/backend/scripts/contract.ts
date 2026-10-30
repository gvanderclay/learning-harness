// Writes or checks the committed OpenAPI contract.
//   node spike/backend/scripts/contract.ts write
//   node spike/backend/scripts/contract.ts check   (exits 1 on drift)
import { readFile, writeFile } from "node:fs/promises";
import { generateOpenApi } from "../src/openapi.ts";

const path = new URL("../../../contract/openapi.json", import.meta.url);
const mode = process.argv[2];
const fresh = await generateOpenApi();

if (mode === "write") {
  await writeFile(path, fresh);
  console.log(`wrote ${path.pathname}`);
} else if (mode === "check") {
  const committed = await readFile(path, "utf8").catch(() => "");
  if (committed !== fresh) {
    console.error(
      "contract/openapi.json differs from the backend's schemas. Run: just contract"
    );
    process.exit(1);
  }
  console.log("contract/openapi.json is up to date");
} else {
  console.error("usage: contract.ts write|check");
  process.exit(2);
}
