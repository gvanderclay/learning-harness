import { writeFile } from "node:fs/promises";
import { faux } from "@learning-harness/models";
import { runBackend } from "../live-backend.ts";

runBackend(async (config) => {
  await writeFile(
    config.credentialsFile,
    JSON.stringify({
      argv: process.argv,
      debugCaptureDirectory: config.debugCaptureDirectory,
      environment: process.env,
      execArgv: process.execArgv,
      mechanics: config.mechanics,
      modelOverride: config.modelOverride,
      modelsFile: config.modelsFile,
      pid: process.pid,
    })
  );
  return faux([]).runtime;
});
