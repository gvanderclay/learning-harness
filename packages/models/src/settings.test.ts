import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  CredentialFileStore,
  ModelSettings,
  ModelSettingsError,
} from "./index.ts";

const chatgptSettings = /ChatGPT.*Settings/u;
const mistralSettings = /Mistral.*Settings/u;
const settingsProblem = /Settings/u;
const imageProblem = /image/u;

test("model settings default, strict validation, atomic replacement and repair", async (t) => {
  await mkdir(".scratch/tmp", { recursive: true });
  const directory = await mkdtemp(".scratch/tmp/models-");
  t.after(() => rm(directory, { force: true, recursive: true }));
  const file = join(directory, "models.json");
  const settings = new ModelSettings(
    file,
    new CredentialFileStore(join(directory, "credentials.json"))
  );
  const initial = await settings.describe();
  assert.equal(initial.choices.tutor.provider, "openai");
  assert.equal(initial.choices.tutor.id, "gpt-6-luna");
  assert.equal(initial.choices.tutor.thinking, "medium");
  assert.equal(initial.choices.checker, undefined);
  assert.equal(initial.choices.reading, undefined);
  assert.deepEqual(initial.defaults, initial.choices);
  assert.deepEqual(
    initial.models
      .filter((m) => m.recommended)
      .map((m) => `${m.provider}/${m.id}`)
      .sort(),
    [
      "mistral/deepseek-v4-1-flash-1017",
      "mistral/mistral-large-4",
      "mistral/mistral-medium-latest",
      "mistral/mistral-small-latest",
      "openai/gpt-6-luna",
      "openai/gpt-6.1-sol",
    ].sort()
  );
  assert.equal(
    initial.providers.find((p) => p.id === "openai")?.billing,
    "plan"
  );
  assert.equal(
    initial.providers.find((p) => p.id === "mistral")?.billing,
    "per-use"
  );
  assert.deepEqual(
    initial.models.find((m) => m.id === "mistral-medium-latest")?.price,
    { input: 1.5, output: 7.5 }
  );
  assert.equal(
    initial.models.every((m) => m.thinking.includes(m.defaultThinking)),
    true
  );
  // Catalog v2 keeps the existing shortlist; Large 4 now supports low/medium/high.
  assert.deepEqual(
    initial.models
      .filter((m) => m.recommended && m.image)
      .map(({ id, thinking, defaultThinking, price }) => ({
        defaultThinking,
        id,
        price,
        thinking,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    [
      {
        defaultThinking: "medium",
        id: "gpt-6-luna",
        price: { input: 0.1, output: 0.5 },
        thinking: ["off", "low", "medium", "high", "xhigh", "max"],
      },
      {
        defaultThinking: "medium",
        id: "gpt-6.1-sol",
        price: { input: 2, output: 10 },
        thinking: ["low", "medium", "high", "xhigh", "max"],
      },
      {
        defaultThinking: "medium",
        id: "mistral-large-4",
        price: { input: 0.7, output: 2.1 },
        thinking: ["low", "medium", "high"],
      },
      {
        defaultThinking: "high",
        id: "mistral-medium-latest",
        price: { input: 1.5, output: 7.5 },
        thinking: ["off", "high"],
      },
      {
        defaultThinking: "high",
        id: "mistral-small-latest",
        price: { input: 0.15, output: 0.6 },
        thinking: ["off", "high"],
      },
    ].sort((a, b) => a.id.localeCompare(b.id))
  );
  assert.deepEqual(
    initial.providers.map((p) => p.available),
    [false, false]
  );
  await assert.rejects(settings.resolve(), chatgptSettings);
  await assert.rejects(
    settings.save({ tutor: { ...initial.choices.tutor, thinking: "made-up" } }),
    ModelSettingsError
  );
  await assert.rejects(
    settings.save({
      tutor: { ...initial.choices.tutor, provider: "opencode-go" },
    }),
    ModelSettingsError
  );
  const text = initial.models.find(
    (m) => m.provider === "mistral" && m.id === "deepseek-v4-1-flash-1017"
  );
  assert.ok(text, "DeepSeek is available from the installed Mistral catalog");
  assert.equal(text.recommended, true);
  assert.equal(text.name, "DeepSeek V4.1 Flash 1017");
  assert.equal(text.image, false);
  assert.deepEqual(text.price, { input: 0.3, output: 1.2 });
  assert.deepEqual(text.thinking, ["off", "low", "high", "max"]);
  assert.equal(text.defaultThinking, "low");
  const deepseek = { id: text.id, provider: text.provider, thinking: "low" };
  const selected = await settings.save({ checker: deepseek, tutor: deepseek });
  assert.deepEqual(selected.choices, { checker: deepseek, tutor: deepseek });
  await assert.rejects(
    settings.save({
      ...initial.choices,
      reading: deepseek,
    }),
    imageProblem
  );
  await writeFile(file, "{broken");
  assert.match((await settings.describe()).problem ?? "", settingsProblem);
  await assert.rejects(settings.resolve(), settingsProblem);
  await settings.save(initial.choices);
  assert.equal((await settings.describe()).problem, undefined);
  // biome-ignore lint/suspicious/noBitwiseOperators: isolate POSIX permission bits.
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test("Mistral key stays in credentials; task inheritance and explicit thinking resolve without environment auth", async (t) => {
  await mkdir(".scratch/tmp", { recursive: true });
  const directory = await mkdtemp(".scratch/tmp/mistral-");
  t.after(() => rm(directory, { force: true, recursive: true }));
  const credentials = new CredentialFileStore(
    join(directory, "credentials.json")
  );
  const settings = new ModelSettings(
    join(directory, "models.json"),
    credentials
  );
  const key = "synthetic-private-key";
  const state = await settings.setMistralKey(key);
  assert.equal(JSON.stringify(state).includes(key), false);
  assert.equal(
    state.providers.find((p) => p.id === "mistral")?.available,
    true
  );
  assert.deepEqual(await credentials.read("mistral"), { key, type: "api_key" });
  const candidate = state.models.find(
    (m) => m.provider === "mistral" && m.image
  );
  assert.ok(candidate);
  const choice = {
    id: candidate.id,
    provider: candidate.provider,
    thinking: candidate.thinking.at(-1),
  };
  await settings.save({ tutor: choice });
  const inherited = await settings.resolve();
  assert.equal(inherited.tutor, inherited.checker);
  assert.equal(inherited.tutor, inherited.reading);
  assert.equal(inherited.tutor.thinking, choice.thinking);
  const saved = await readFile(join(directory, "models.json"), "utf8");
  assert.equal(saved.includes(key), false);
  await settings.removeMistralKey();
  assert.equal(await credentials.read("mistral"), undefined);
  await assert.rejects(settings.resolve(), mistralSettings);
  // A run's already resolved model/thinking does not mutate with a later save.
  assert.equal(inherited.tutor.model.id, candidate.id);
});
