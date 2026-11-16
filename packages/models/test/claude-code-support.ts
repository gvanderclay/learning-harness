import assert from "node:assert/strict";
import type { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

/** SDK 1.32.1 exact-optional mismatch: client/streamableHttp.d.ts sessionId returns
 * string | undefined, shared/transport.d.ts:121 declares sessionId?: string.
 * shared/protocol.js:219–249 tolerates absent callbacks; no runtime behavior is changed.
 */
export function required<T>(value: T | undefined): T {
  assert.notEqual(value, undefined);
  return value as T;
}

export function clientTransport(
  transport: StreamableHTTPClientTransport
): Transport {
  return transport as Transport;
}
