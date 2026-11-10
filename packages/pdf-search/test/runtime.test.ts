import assert from "node:assert/strict";
import { test } from "node:test";
import { LocalRuntime, loadNativeEngine } from "../src/runtime.ts";

test("supported Metal flags, token API, pooled vectors and reverse shutdown; partial startup cleans resources", async () => {
  for (const failure of ["none", "model", "context", "cancel"] as const) {
    const disposed: string[] = [];
    const controller = new AbortController();
    const engine = loadNativeEngine(
      "verified.gguf",
      controller.signal,
      async (options) => {
        assert.equal(options.gpu, "metal");
        assert.equal(options.build, "never");
        assert.equal(options.skipDownload, true);
        return {
          dispose: async () => {
            disposed.push("llama");
          },
          gpu: "metal",
          loadModel: async (modelOptions) => {
            assert.equal(modelOptions.modelPath, "verified.gguf");
            assert.equal(modelOptions.gpuLayers, "max");
            if (failure === "model") {
              throw new Error("model failure");
            }
            return {
              createEmbeddingContext: async (contextOptions) => {
                assert.equal(contextOptions.contextSize, 2048);
                if (failure === "context") {
                  throw new Error("context failure");
                }
                if (failure === "cancel") {
                  controller.abort();
                }
                return {
                  calculateInputLength: () => 7,
                  dispose: async () => {
                    disposed.push("context");
                  },
                  getEmbeddingFor: async () => ({ vector: [1] }),
                };
              },
              dispose: async () => {
                disposed.push("model");
              },
            };
          },
        };
      }
    );
    if (failure === "none") {
      const loaded = await engine;
      assert.equal(loaded.calculateInputLength("x"), 7);
      assert.deepEqual(await loaded.embed("x"), [1]);
      await loaded.dispose();
    } else {
      await assert.rejects(engine);
    }
    const expected = ["context", "model", "llama"];
    if (failure === "model") {
      expected.splice(0, 2);
    }
    if (failure === "context") {
      expected.splice(0, 1);
    }
    assert.deepEqual(disposed, expected);
  }
});
test("runtime initializes once only after per-request acquisition, shares startup, reuses verified load", async () => {
  const reached = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  let acquired = 0,
    loads = 0,
    disposed = 0;
  const engine = {
    calculateInputLength: () => 10,
    dispose: async () => {
      disposed += 1;
    },
    embed: async () => [1],
  };
  const runtime = new LocalRuntime({
    acquire: async () => {
      acquired += 1;
      return "verified.gguf";
    },
    load: async () => {
      loads += 1;
      reached.resolve();
      await release.promise;
      return engine;
    },
    modelDirectory: "unused",
    protection: { home: "unused", protectedRoots: [] },
  });
  const a = runtime.get(),
    b = runtime.get();
  await reached.promise;
  release.resolve();
  assert.equal(await a, await b);
  assert.equal(acquired, 2);
  assert.equal(loads, 1);
  assert.equal(await runtime.get(), engine);
  assert.equal(acquired, 2);
  await runtime.dispose();
  assert.equal(disposed, 1);
});
test("failed acquisition (consent/hash) never invokes native loader", async () => {
  let loads = 0;
  const runtime = new LocalRuntime({
    acquire: async () => {
      throw new Error("unverified");
    },
    load: async () => {
      loads += 1;
      throw new Error("native");
    },
    modelDirectory: "unused",
    protection: { home: "unused", protectedRoots: [] },
  });
  await assert.rejects(runtime.get(), /unverified/u);
  assert.equal(loads, 0);
});
