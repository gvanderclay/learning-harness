import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

/** SDK 1.32.1 accessors return T | undefined where Transport declares exact-optional
 * properties, rejected by exactOptionalPropertyTypes. Installed shared/transport.d.ts:90–121
 * and server/streamableHttp.d.ts:72–86 disagree; shared/protocol.js:219–249 reads callbacks
 * optionally before assigning them. This type-only boundary preserves that runtime contract.
 */
export function serverTransport(
  transport: StreamableHTTPServerTransport
): Transport {
  return transport as Transport;
}
