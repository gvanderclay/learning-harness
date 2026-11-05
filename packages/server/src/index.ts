import { readFile } from "node:fs/promises";
import type { Sessions } from "@learning-harness/session";
import { createServer } from "./app.ts";

export interface Server {
  close: () => Promise<void>;
  readonly port: number;
}

export async function serve(input: {
  readonly sessions: Sessions;
  readonly bearerToken: string;
  readonly port?: number;
  readonly mechanics?: "choice" | "recall";
}): Promise<Server> {
  const app = await createServer(input);
  try {
    await app.listen({ host: "127.0.0.1", port: input.port ?? 0 });
    const address = app.server.address();
    if (!address || typeof address === "string") {
      throw new Error("The backend did not acquire a loopback TCP port.");
    }
    return { close: () => app.close(), port: address.port };
  } catch (error) {
    await app.close();
    throw error;
  }
}

export async function openAPI(): Promise<string> {
  const app = await createServer({ bearerToken: "unused-for-generation" });
  try {
    await app.ready();
    return `${JSON.stringify(app.swagger(), null, 2)}\n`;
  } finally {
    await app.close();
  }
}

export async function assertContractUnchanged(
  committedPath: string
): Promise<void> {
  const fresh = await openAPI();
  if ((await readFile(committedPath, "utf8")) !== fresh) {
    throw new Error(
      "contract/openapi.json differs from the v1 schemas. Run just contract."
    );
  }
}
