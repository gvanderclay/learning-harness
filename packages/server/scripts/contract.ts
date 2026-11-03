import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { assertContractUnchanged, openAPI } from "../src/index.ts";

const path = new URL("../../../contract/openapi.json", import.meta.url);
switch (process.argv[2]) {
  case "write":
    await writeFile(path, await openAPI());
    break;
  case "check":
    await assertContractUnchanged(fileURLToPath(path));
    break;
  default:
    throw new Error("Usage: contract.ts write|check");
}
