import type { CommandWire, StreamEvent } from "@learning-harness/contract";
import type { Command, Sessions } from "@learning-harness/session";
import type { FastifyInstance } from "fastify";

export interface Server {
  close(): Promise<void>;
  readonly port: number;
}
/** Launch token is provided by the app, not persisted in course files. Only loopback listens. */
export async function serve(input: {
  readonly sessions: Sessions;
  readonly bearerToken: string;
  readonly port?: number;
}): Promise<Server> {
  throw new Error("not implemented");
}
/** Structural schema validation is Fastify's job; parse IDs into validated domain values here. */
function commandFromWire(value: CommandWire): Command {
  throw new Error("not implemented");
}
/** Single status mapping, shared by all command routes, no HTTP status inside Session or Record.
 * accepted 202; malformed 400; unknown 404; all domain refusals 409.
 * Store faults 503 and unsupported/corrupt records typed 422; auth failures 401.
 */
function registerRoutes(app: FastifyInstance, sessions: Sessions): void {
  throw new Error("not implemented");
}
function encodeFrame(event: StreamEvent): string {
  throw new Error("not implemented");
}
/** Emit deterministic OpenAPI JSON for committed contract/openapi.json, without binding a socket. */
export async function openAPI(): Promise<string> {
  throw new Error("not implemented");
}
export async function assertContractUnchanged(
  committedPath: string
): Promise<void> {
  throw new Error("not implemented");
}
