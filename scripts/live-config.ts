import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

export const BackendConfigSchema = Type.Object(
  {
    credentialsFile: Type.String({ minLength: 1 }),
    labsDirectory: Type.String({ minLength: 1 }),
    mechanics: Type.Union([Type.Literal("choice"), Type.Literal("recall")]),
    modelId: Type.String({ minLength: 1 }),
    promptsDirectory: Type.String({ minLength: 1 }),
    token: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false }
);
export type BackendConfig = Static<typeof BackendConfigSchema>;
export class LaunchError extends Error {}
export function backendConfig(value: unknown): BackendConfig {
  if (!Value.Check(BackendConfigSchema, value)) {
    throw new LaunchError(
      "Invalid backend configuration. Check --labs, --model and --mechanics."
    );
  }
  return value;
}
export function liveOptions(
  args: readonly string[],
  root: string,
  environment: NodeJS.ProcessEnv
) {
  const options = {
    credentialsFile: resolve(
      environment.LH_CREDENTIALS_FILE ??
        join(
          homedir(),
          "Library/Application Support/dev.learningharness.app/credentials.json"
        )
    ),
    labsDirectory: join(homedir(), "workspace/legacy-labs"),
    mechanics: "choice" as "choice" | "recall",
    modelId: "gpt-6-luna",
    promptsDirectory: join(root, "packages/phases/prompts"),
  };
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (!value?.trim() || value.startsWith("--")) {
      throw new LaunchError(
        "Use --labs DIRECTORY, --model MODEL or --mechanics choice|recall."
      );
    }
    if (key === "--labs") {
      options.labsDirectory = resolve(value);
    } else if (key === "--model") {
      options.modelId = value;
    } else if (
      key === "--mechanics" &&
      (value === "choice" || value === "recall")
    ) {
      options.mechanics = value;
    } else {
      throw new LaunchError(
        "Use --labs DIRECTORY, --model MODEL or --mechanics choice|recall."
      );
    }
  }
  return options;
}
