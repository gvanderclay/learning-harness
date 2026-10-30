// Starts the spike backend on 127.0.0.1.
// Env: LH_TOKEN (required, per-launch bearer token), LH_PORT (default 4317),
// LH_LABS_DIR (required: the course repo's labs directory), LH_LAB (default
// cache-stampede). Session records go to <LH_LABS_DIR>/<LH_LAB>/sessions/.
import { resolve } from "node:path";
import { configuredRuntime } from "./providers.ts";
import { startServer } from "./server.ts";
import { teachReplies } from "./session.ts";
import { SessionStore } from "./store.ts";

const token = process.env.LH_TOKEN;
if (!token) {
  console.error("LH_TOKEN is required");
  process.exit(2);
}
const labsDir = process.env.LH_LABS_DIR;
if (!labsDir) {
  console.error("LH_LABS_DIR is required (the directory holding the labs)");
  process.exit(2);
}
const store = new SessionStore(
  resolve(labsDir),
  process.env.LH_LAB ?? "cache-stampede"
);
const port = Number(process.env.LH_PORT ?? 4317);
const runtime = await configuredRuntime();
await startServer({
  port,
  session: {
    replies: teachReplies,
    store,
    tokensPerSecond: 20,
    ...(runtime ? { runtime } : {}),
  },
  token,
});
console.log(`spike backend listening on http://127.0.0.1:${port}`);
console.log(`session records in ${store.dir()}`);
console.log(
  `model: ${runtime ? `${runtime.model.provider}/${runtime.model.id}` : "faux"}`
);
