import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { WebPage } from "@learning-harness/web";
import { createWebClient, type WebClient } from "@learning-harness/web";
import { type TSchema, Type } from "typebox";
import { Value } from "typebox/value";

// Resolve and probe once per backend process, not once per model request.
export const defaultWebClient = createWebClient();
const searchInput = Type.Object({
  limit: Type.Optional(
    Type.Integer({
      description: "Number of search results requested from Ketch.",
      minimum: 1,
    })
  ),
  query: Type.String({ description: "The complete search query." }),
});
const fetchInput = Type.Object({
  url: Type.String({ description: "The HTTP or HTTPS page URL to read." }),
});
function failure(name: string, error: unknown) {
  const text =
    name +
    " failed: " +
    (error instanceof Error ? error.message : String(error));
  return {
    content: [{ text, type: "text" as const }],
    details: { ok: false },
    isError: true,
  };
}

/** Awaited like pdf; the saved result is the exact delivered snapshot. */
export function webTools(
  client: WebClient | null = defaultWebClient,
  archive?: {
    save: (url: string, page: WebPage) => Promise<void>;
    failed: (error: unknown) => void;
  }
): AgentTool<TSchema>[] {
  if (!client) {
    return [];
  }
  return [
    {
      description:
        "Search the web and return result titles, URLs and descriptions.",
      execute: async (_id, input: unknown, signal) => {
        signal?.throwIfAborted();
        if (!Value.Check(searchInput, input)) {
          return failure(
            "web_search",
            "provide a query string and, optionally, a positive integer limit."
          );
        }
        try {
          const results = await client.search(input.query, input.limit, signal);
          const text = JSON.stringify(results, null, 2);
          return {
            content: [{ text, type: "text" }],
            details: {
              ok: true,
              source: { target: input.query, text, tool: "web_search" },
              web: { query: input.query, results },
            },
            isError: false,
          };
        } catch (error) {
          signal?.throwIfAborted();
          return failure("web_search", error);
        }
      },
      executionMode: "sequential",
      label: "Web search",
      name: "web_search",
      parameters: searchInput,
    },
    {
      description:
        "Read a public HTTP or HTTPS page and return its title, URL and full markdown.",
      execute: async (_id, input: unknown, signal) => {
        signal?.throwIfAborted();
        if (!Value.Check(fetchInput, input)) {
          return failure("web_fetch", "provide a URL string.");
        }
        try {
          const page = await client.fetch(input.url, signal);
          if (archive) {
            try {
              await archive.save(input.url, page);
            } catch (error) {
              archive.failed(error);
            }
          }
          const title = page.title.trim() || new URL(page.url).host;
          const wrapper = `${title}\n${page.url}\n\n`;
          const text = wrapper + page.markdown;
          return {
            content: [{ text, type: "text" }],
            details: {
              ok: true,
              source: { target: page.url, text, title, tool: "web_fetch" },
              web: { ...page, fetchedAt: new Date().toISOString() },
            },
            isError: false,
          };
        } catch (error) {
          signal?.throwIfAborted();
          return failure("web_fetch", error);
        }
      },
      executionMode: "sequential",
      label: "Web page",
      name: "web_fetch",
      parameters: fetchInput,
    },
  ];
}
