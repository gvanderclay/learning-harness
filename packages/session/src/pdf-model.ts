import type { PdfModelWire } from "@learning-harness/contract";
import { MODEL, type PdfModelStore } from "@learning-harness/pdf-search";

export type PdfModelBackend = Pick<PdfModelStore, "readiness" | "acquire">;
export interface PdfModelStart {
  readonly id: string;
  readonly revision: string;
  readonly sha256: string;
}

/** App-scoped, explicit Settings operation; never shares the tutor's controller.
 * Receipts live for this backend lifetime, so a lost start receipt cannot redownload.
 * Only readiness is cached/coalesced; native loading verifies weights independently. */
export class PdfModelAcquisition {
  readonly #backend: PdfModelBackend;
  readonly #stop = new AbortController();
  readonly #receipts = new Map<string, string>();
  #state: PdfModelWire = { model: modelIdentity(), state: "verifying" };
  #checking: Promise<void> | undefined;
  #active:
    | {
        readonly id: string;
        readonly stop: AbortController;
        readonly done: Promise<void>;
      }
    | undefined;
  constructor(backend: PdfModelBackend) {
    this.#backend = backend;
  }

  current(): PdfModelWire {
    return { ...this.#state, model: { ...this.#state.model } };
  }

  async status(): Promise<PdfModelWire> {
    if (!(this.#checking || this.#active || this.#stop.signal.aborted)) {
      this.#checking = this.#verify();
    }
    const checking = this.#checking;
    try {
      await checking;
    } finally {
      if (this.#checking === checking) {
        this.#checking = undefined;
      }
    }
    return { ...this.#state, model: { ...this.#state.model } };
  }

  async #verify(): Promise<void> {
    const before = this.#state;
    try {
      const ready = await this.#backend.readiness(this.#stop.signal);
      if (
        !this.#active &&
        this.#state === before &&
        (ready === "ready" ||
          ["verifying", "missing", "ready"].includes(before.state))
      ) {
        this.#state = {
          model: modelIdentity(),
          state: ready === "invalid" ? "failed" : ready,
          ...(ready === "invalid"
            ? { error: "The cached model is invalid. Try Again to replace it." }
            : {}),
        };
      }
    } catch {
      if (!this.#active && this.#state === before) {
        this.#state = {
          error:
            "The local model could not be verified. Check storage access before trying again.",
          model: modelIdentity(),
          state: "failed",
        };
      }
    }
  }

  start(input: PdfModelStart): {
    kind: "accepted" | "invalid" | "busy" | "id-reused" | "closed";
  } {
    if (this.#stop.signal.aborted) {
      return { kind: "closed" };
    }
    if (input.revision !== MODEL.revision || input.sha256 !== MODEL.sha256) {
      return { kind: "invalid" };
    }
    const fingerprint = JSON.stringify([input.revision, input.sha256]);
    const receipt = this.#receipts.get(input.id);
    if (receipt !== undefined) {
      return { kind: receipt === fingerprint ? "accepted" : "id-reused" };
    }
    if (this.#active) {
      return { kind: "busy" };
    }
    this.#receipts.set(input.id, fingerprint);
    const stop = new AbortController();
    this.#state = {
      model: modelIdentity(),
      operationId: input.id,
      state: "downloading",
    };
    const done = this.#acquire(input.id, stop.signal);
    this.#active = { done, id: input.id, stop };
    // Attach both handlers; ownership remains until explicit drain/close or settlement.
    done.then(
      () => {
        if (this.#active?.id === input.id) {
          this.#active = undefined;
        }
      },
      () => {
        if (this.#active?.id === input.id) {
          this.#active = undefined;
        }
      }
    );
    return { kind: "accepted" };
  }
  async #acquire(id: string, signal: AbortSignal): Promise<void> {
    try {
      await this.#backend.acquire(signal);
      // The library's publication commit wins over a late abort.
      this.#state = { model: modelIdentity(), operationId: id, state: "ready" };
    } catch {
      this.#state = {
        model: modelIdentity(),
        operationId: id,
        state: signal.aborted ? "cancelled" : "failed",
        ...(signal.aborted
          ? {}
          : {
              error:
                "Model download failed. Check the connection and storage, then explicitly Try Again.",
            }),
      };
    }
  }
  cancel(id: string): boolean {
    if (this.#active?.id !== id) {
      return false;
    }
    this.#active.stop.abort();
    return true;
  }
  async drain(): Promise<void> {
    await this.#active?.done;
  }
  async close(): Promise<void> {
    this.#stop.abort();
    this.#active?.stop.abort();
    await Promise.allSettled([this.#checking, this.#active?.done]);
  }
}
function modelIdentity(): PdfModelWire["model"] {
  return {
    estimatedBytes: MODEL.estimatedBytes,
    name: "EmbeddingGemma 2",
    repo: MODEL.repo,
    revision: MODEL.revision,
    sha256: MODEL.sha256,
  };
}
