import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { defaultAppPaths } from "@learning-harness/storage";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

export const BackendConfigSchema = Type.Object(
  {
    /** The request layout stamped on new learning sessions; absent keeps the legacy one. */
    contextLayout: Type.Optional(Type.Literal("event-anchored")),
    credentialsFile: Type.String({ minLength: 1 }),
    debugCaptureDirectory: Type.Optional(Type.String({ minLength: 1 })),
    /** The learner's app-wide allowed folders (read-only learner-file access). */
    foldersFile: Type.String({ minLength: 1 }),
    labsDirectory: Type.String({ minLength: 1 }),
    mechanics: Type.Union([Type.Literal("choice"), Type.Literal("recall")]),
    modelOverride: Type.Optional(
      Type.Object(
        {
          id: Type.String({ minLength: 1 }),
          provider: Type.String({ minLength: 1 }),
        },
        { additionalProperties: false }
      )
    ),
    modelsFile: Type.String({ minLength: 1 }),
    pdfModelDirectory: Type.String({ minLength: 1 }),
    pdfStoreDirectory: Type.String({ minLength: 1 }),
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
  const defaults = defaultAppPaths(homedir());
  const options = {
    credentialsFile: resolve(
      environment.LH_CREDENTIALS_FILE ?? defaults.credentialsFile
    ),
    debugCaptureDirectory: undefined as string | undefined,
    foldersFile: resolve(
      environment.LH_ALLOWED_FOLDERS_FILE ?? defaults.foldersFile
    ),
    labsDirectory: join(homedir(), "workspace/legacy-labs"),
    mechanics: "choice" as "choice" | "recall",
    modelsFile: resolve(environment.LH_MODELS_FILE ?? defaults.modelsFile),
    pdfModelDirectory: defaults.pdfModelDirectory,
    pdfStoreDirectory: defaults.pdfStoreDirectory,
    promptsDirectory: join(root, "packages/phases/prompts"),
  };
  for (let index = 0; index < args.length; ) {
    const key = args[index];
    if (key === "--debug-capture") {
      options.debugCaptureDirectory = defaults.debugCaptureDirectory;
      index += 1;
      continue;
    }
    const value = args[index + 1];
    index += 2;
    if (!value?.trim() || value.startsWith("--")) {
      throw new LaunchError(
        "Use --labs DIRECTORY, --model MODEL or --mechanics choice|recall; add --debug-capture to save private diagnostics."
      );
    }
    if (key === "--labs") {
      options.labsDirectory = resolve(value);
    } else if (key === "--model") {
      throw new LaunchError(
        "Choose models in Models in Settings. --model is only supported by just live-drive start PROVIDER/MODEL."
      );
    } else if (
      key === "--mechanics" &&
      (value === "choice" || value === "recall")
    ) {
      options.mechanics = value;
    } else {
      throw new LaunchError(
        "Use --labs DIRECTORY, --model MODEL or --mechanics choice|recall; add --debug-capture to save private diagnostics."
      );
    }
  }
  const { debugCaptureDirectory: capture, ...rest } = options;
  return { ...rest, ...(capture ? { debugCaptureDirectory: capture } : {}) };
}
