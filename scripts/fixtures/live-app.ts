import assert from "node:assert/strict";
import { rename, writeFile } from "node:fs/promises";

const [, , output] = process.argv;
if (!output) {
  throw new Error("Missing test output");
}
const url = process.env.LH_BASE_URL;
const token = process.env.LH_TOKEN;
assert.ok(url && token);
assert.equal(process.env.LH_FAUX_PREVIEW_SESSION, "");
assert.equal(process.env.LH_SWIFT_INTEGRATION, "");
const response = await fetch(`${url}/v1/labs`, {
  headers: { authorization: `Bearer ${token}` },
});
assert.equal(response.status, 200);
await writeFile(
  `${output}.pending`,
  JSON.stringify({
    baseURL: url,
    labs: await response.json(),
    pid: process.pid,
  })
);
await rename(`${output}.pending`, output);
if (process.argv[3] === "hold") {
  setInterval(() => undefined, 1000);
}
