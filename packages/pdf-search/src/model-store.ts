import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  type Protection,
  requireProtectedDirectory,
} from "@learning-harness/sources";
import { privateFile } from "./files.ts";
import { acquireModel, hashFile, MODEL } from "./model.ts";

export type ModelReadiness = "missing" | "invalid" | "ready";

/** Trusted composition-root API. No PDF/index/native runtime is involved.
 * Acquisition is an explicit action for MODEL only, never a tutor-supplied URL. */
export class PdfModelStore {
  readonly #directory: string;
  readonly #protection: Protection;
  #verified: { signature: string; ready: ModelReadiness } | undefined;
  #checking: Promise<ModelReadiness> | undefined;
  constructor(options: {
    readonly directory: string;
    readonly protection: Protection;
  }) {
    this.#directory = resolve(options.directory);
    this.#protection = options.protection;
    requireProtectedDirectory(
      this.#directory,
      this.#protection,
      "PDF modelDirectory"
    );
  }
  async readiness(signal?: AbortSignal): Promise<ModelReadiness> {
    signal?.throwIfAborted();
    this.#checking ??= this.#readiness(signal);
    const checking = this.#checking;
    try {
      return await checking;
    } finally {
      if (this.#checking === checking) {
        this.#checking = undefined;
      }
    }
  }
  async #readiness(signal?: AbortSignal): Promise<ModelReadiness> {
    const path = join(this.#directory, MODEL.filename);
    signal?.throwIfAborted();
    try {
      await privateFile(path, this.#protection);
      const info = await stat(path, { bigint: true });
      const signature = [
        info.dev,
        info.ino,
        info.size,
        info.mtimeNs,
        info.ctimeNs,
      ].join(":");
      if (this.#verified?.signature === signature) {
        return this.#verified.ready;
      }
      const ready =
        (await hashFile(path, signal)) === MODEL.sha256 ? "ready" : "invalid";
      this.#verified = { ready, signature };
      return ready;
    } catch (error) {
      signal?.throwIfAborted();
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.#verified = undefined;
        return "missing";
      }
      throw error;
    }
  }
  async acquire(signal: AbortSignal): Promise<void> {
    await acquireModel({
      consent: () => Promise.resolve(true),
      directory: this.#directory,
      protection: this.#protection,
      signal,
    });
  }
}
