import { buildServer } from "./server.ts";
import { teachReplies } from "./session.ts";
import { SessionStore } from "./store.ts";

/** The OpenAPI document as committed: stable key order, two-space indent, trailing newline. */
export async function generateOpenApi(): Promise<string> {
  const app = await buildServer({
    // No request is served, so the store is never read or written.
    session: {
      replies: teachReplies,
      store: new SessionStore("/nonexistent", "none"),
    },
    token: "unused",
  });
  await app.ready();
  const document = app.swagger();
  await app.close();
  return `${JSON.stringify(document, null, 2)}\n`;
}
