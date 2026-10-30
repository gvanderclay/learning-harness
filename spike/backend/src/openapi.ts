import { buildServer } from "./server.ts";
import { echoReplies } from "./session.ts";

/** The OpenAPI document as committed: stable key order, two-space indent, trailing newline. */
export async function generateOpenApi(): Promise<string> {
  const app = await buildServer({
    session: { replies: echoReplies },
    token: "unused",
  });
  await app.ready();
  const document = app.swagger();
  await app.close();
  return `${JSON.stringify(document, null, 2)}\n`;
}
