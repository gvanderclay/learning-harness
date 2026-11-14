import { join } from "node:path";

/** Default private locations only. Callers own overrides, admission and creation. */
export function defaultAppPaths(home: string) {
  const appSupport = join(
    home,
    "Library/Application Support/dev.learningharness.app"
  );
  return {
    credentialsFile: join(appSupport, "credentials.json"),
    debugCaptureDirectory: join(appSupport, "debug"),
    foldersFile: join(appSupport, "allowed-folders.json"),
    modelsFile: join(appSupport, "models.json"),
    pdfModelDirectory: join(appSupport, "pdf-models"),
    pdfStoreDirectory: join(appSupport, "pdf-store"),
  };
}
