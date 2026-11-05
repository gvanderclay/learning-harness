import { CredentialFileStore } from "../src/credentials.ts";

const [, , path] = process.argv;
if (!(path && process.send)) {
  throw new Error("expected credential path and IPC");
}
const store = new CredentialFileStore(path);
process.send("ready");
process.once("message", async () => {
  try {
    for (let i = 0; i < 10; i += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each increment must finish before the next.
      await store.modify("count", (old) => {
        const count = old?.type === "api_key" ? Number(old.key) : 0;
        return Promise.resolve({ key: String(count + 1), type: "api_key" });
      });
    }
    process.disconnect();
  } catch {
    process.exitCode = 1;
    process.disconnect();
  }
});
