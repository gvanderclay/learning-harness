import type { Usage } from "@earendil-works/pi-ai";
import type { TranscriptEntry, TurnId } from "./index.ts";

export interface Compaction {
  readonly afterEntryId: string;
  /** Completed provider replies only, including an unusable length-stopped summary. */
  readonly calls: readonly Usage[];
  readonly id: string;
  readonly model: {
    readonly api: string;
    readonly id: string;
    readonly provider: string;
    readonly thinking: string;
  };
  readonly result:
    | {
        readonly kind: "complete";
        readonly firstKeptEntryId: string;
        readonly summary: string;
        readonly state?: {
          readonly asOfEntryId: string;
          readonly text: string;
        };
      }
    | { readonly kind: "failed"; readonly reason: string };
  readonly timestamp: number;
  readonly tokensBefore: number;
  readonly turn: TurnId;
}

export type Checkpoint = Compaction & {
  readonly result: Extract<Compaction["result"], { kind: "complete" }>;
};

export function activeCompaction(
  compactions: readonly Compaction[] = []
): Checkpoint | undefined {
  return compactions.findLast(
    (item): item is Checkpoint => item.result.kind === "complete"
  );
}

/** Stable entry identities survive repair inserting interrupted tool results. */
export function compactionProblems(
  entries: readonly TranscriptEntry[],
  compactions: readonly Compaction[] = []
): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  let previousCut = 0;
  let previousAfter = -1;
  for (const item of compactions) {
    const after = entries.findIndex((entry) => entry.id === item.afterEntryId);
    if (ids.has(item.id)) {
      problems.push("duplicate compaction id");
    }
    ids.add(item.id);
    if (after < 0 || after < previousAfter) {
      problems.push("compaction has an invalid observation boundary");
    }
    previousAfter = after;
    if (item.result.kind !== "complete") {
      continue;
    }
    const cut = entries.findIndex(
      (entry) =>
        item.result.kind === "complete" &&
        entry.id === item.result.firstKeptEntryId
    );
    if (cut <= previousCut || cut > after || entries[cut]?.kind === "tool") {
      problems.push(
        "compaction has an invalid or non-advancing retained boundary"
      );
    }
    const observed = entries.slice(0, after + 1);
    const dropsPending = entries
      .slice(0, cut)
      .some(
        (entry) =>
          entry.kind === "assistant" &&
          entry.questions.some(
            (question) =>
              !observed.some(
                (result) =>
                  result.kind === "tool" &&
                  result.source.assistantId === entry.id &&
                  result.source.ordinal === question.source.ordinal
              )
          )
      );
    if (dropsPending) {
      problems.push("compaction discards a pending question");
    }
    if (!item.result.summary.trim()) {
      problems.push("compaction summary is empty");
    }
    previousCut = cut;
  }
  return problems;
}
