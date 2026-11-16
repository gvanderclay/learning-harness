// Adapted from LearnHarness cb25c8e, src/agent/claude-code/live-processes.ts (AGPL-3.0).
export interface LiveProcess {
  end: () => Promise<void>;
  kill: () => void;
  killOnExit: () => void;
  readonly owner: symbol;
  readonly sessionId: string | undefined;
  toolCallIds: string[];
}

// Tools usually call back within seconds, but a question tool holds its call until the learner
// answers. Past this, the process is killed and the answer starts a fresh one with a full replay.
// It stays under MCP_TOOL_TIMEOUT so the process is killed before the CLI gives up on its own.
export const LIVE_PROCESS_IDLE_TIMEOUT_MS = 10 * 60_000;

/** Test seam (runner.ts's pdfModelOverride idiom). */
export const liveProcessIdleTimeoutMs = {
  current: LIVE_PROCESS_IDLE_TIMEOUT_MS,
};

// Each live process mapped to the timer that kills it if pi never calls back.
const liveProcesses = new Map<
  LiveProcess,
  { timer: NodeJS.Timeout; ending?: Promise<void> }
>();

/** End held children across stream owners, using the same session identity as reuse. */
export async function endClaudeCodeProcesses(
  sessionId?: string
): Promise<void> {
  await Promise.all(
    [...liveProcesses.keys()]
      .filter(
        (child) => sessionId === undefined || child.sessionId === sessionId
      )
      .map((child) => {
        const entry = liveProcesses.get(child);
        if (!entry) {
          return Promise.resolve();
        }
        // Keep disposing children registered until cleanup settles, so concurrent
        // close calls (and the synchronous exit fallback) still see them.
        entry.ending ??= Promise.resolve()
          .then(() => child.end())
          .finally(() => {
            liveProcesses.delete(child);
          });
        return entry.ending;
      })
  );
}

/** Test observation only; the registry itself stays private. */
export function liveProcessCount(): number {
  return liveProcesses.size;
}

// Exit callbacks cannot await child close or filesystem promises. Handled signals
// use normal shutdown first; this also covers explicit process.exit().
process.once("exit", () => {
  for (const child of liveProcesses.keys()) {
    try {
      child.killOnExit();
    } catch (error) {
      console.error("claude CLI exit cleanup failed:", error);
    }
  }
});

export function addLiveProcess(process: LiveProcess): void {
  removeLiveProcess(process);
  const timer = setTimeout(() => {
    removeLiveProcess(process);
    process.kill();
  }, liveProcessIdleTimeoutMs.current);

  timer.unref();

  liveProcesses.set(process, { timer });
}

function hasSameIds(ids: string[], otherIds: string[]): boolean {
  return (
    ids.length === otherIds.length &&
    new Set(otherIds).size === otherIds.length &&
    ids.every((id) => otherIds.includes(id))
  );
}

export function getLiveProcess(
  toolCallIds: string[],
  owner: symbol,
  sessionId: string | undefined
): LiveProcess | null {
  if (!sessionId || toolCallIds.length === 0) {
    return null;
  }

  for (const process of liveProcesses.keys()) {
    if (
      process.owner === owner &&
      process.sessionId === sessionId &&
      hasSameIds(process.toolCallIds, toolCallIds)
    ) {
      return process;
    }
  }

  return null;
}

export function removeLiveProcess(process: LiveProcess): void {
  const entry = liveProcesses.get(process);
  clearTimeout(entry?.timer);
  if (!entry?.ending) {
    liveProcesses.delete(process);
  }
}
