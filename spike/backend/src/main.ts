// Starts the spike backend on 127.0.0.1.
// Env: LH_TOKEN (required, per-launch bearer token), LH_PORT (default 4317).
import { startServer } from "./server.ts";
import { echoReplies } from "./session.ts";

const token = process.env.LH_TOKEN;
if (!token) {
  console.error("LH_TOKEN is required");
  process.exit(2);
}
const port = Number(process.env.LH_PORT ?? 4317);
await startServer({
  port,
  session: { replies: echoReplies, tokensPerSecond: 20 },
  token,
});
console.log(`spike backend listening on http://127.0.0.1:${port}`);
