import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

// LearnHarness src/agent/tools/safe-fetch.ts:16–45. Best-effort only: DNS and
// redirects can change between this check and Ketch; its rewrites, llms.txt
// probe and browser requests are outside this check (docs/web-reading-plan.md §6).
const nonPublic = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  nonPublic.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  // Review additions to LearnHarness: compatible IPv4, deprecated site-local and Teredo.
  ["::", 96],
  ["fec0::", 10],
  ["2001::", 32],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  nonPublic.addSubnet(network, prefix, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  // BlockList handles dotted AND hexadecimal IPv4-mapped IPv6 addresses.
  if (family === 4) {
    return !nonPublic.check(address, "ipv4");
  }
  if (family === 6) {
    return !nonPublic.check(address, "ipv6");
  }
  return false;
}
export interface GuardOptions {
  readonly request?: typeof fetch;
  readonly resolve?: (host: string) => Promise<readonly string[]>;
  readonly signal?: AbortSignal;
}
async function addressesFor(
  host: string,
  options: GuardOptions
): Promise<readonly string[]> {
  if (isIP(host)) {
    return [host];
  }
  try {
    const addresses = await (
      options.resolve ??
      (async (name) =>
        (await lookup(name, { all: true })).map((row) => row.address))
    )(host);
    options.signal?.throwIfAborted();
    return addresses;
  } catch (error) {
    options.signal?.throwIfAborted();
    throw new Error(`Cannot resolve public addresses for ${host}`, {
      cause: error,
    });
  }
}
/** No hop cap or timeout. A redirect cycle hands its already-checked URL to Ketch. */
export async function checkURL(
  input: string,
  options: GuardOptions = {}
): Promise<{ readonly url: string; readonly contentType: string | null }> {
  let url = new URL(input);
  const visited = new Set<string>();
  for (;;) {
    options.signal?.throwIfAborted();
    if (visited.has(url.href)) {
      return { contentType: null, url: url.href };
    }
    const host = url.hostname.replace(/^\[|\]$/gu, "");
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error(
        `refusing scheme ${url.protocol} for ${host || url.href}`
      );
    }
    // biome-ignore lint/performance/noAwaitInLoops: the next hop is known only after the current response, and must pass DNS before HTTP.
    const addresses = await addressesFor(host, options);
    if (
      !addresses.length ||
      addresses.some((address) => !isPublicAddress(address))
    ) {
      throw new Error(`refusing non-public address for ${host}`);
    }
    visited.add(url.href);
    let response: Response;
    try {
      response = await (options.request ?? fetch)(url, {
        redirect: "manual",
        ...(options.signal ? { signal: options.signal } : {}),
      });
      await response.body?.cancel();
    } catch {
      options.signal?.throwIfAborted();
      // The address passed. Ketch may succeed via its different HTTP/browser
      // transport; pre-check HTTP errors likewise must not disable its retry.
      return { contentType: null, url: url.href };
    }
    options.signal?.throwIfAborted();
    const location = response.headers.get("location");
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      url = new URL(location, url);
    } else {
      return {
        contentType: response.headers.get("content-type"),
        url: url.href,
      };
    }
  }
}
