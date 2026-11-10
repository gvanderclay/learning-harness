import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

export const previewControlPath = resolve(
  import.meta.dirname,
  "../.scratch/tmp/scroll-preview-control.json"
);
const Control = Type.Object(
  {
    port: Type.Integer({ maximum: 65_535, minimum: 1 }),
    session: Type.String({ pattern: "^learning_[a-f0-9]{32}$" }),
    token: Type.String({ pattern: "^[a-f0-9]{64}$" }),
  },
  { additionalProperties: false }
);
type Control = Static<typeof Control>;
const commandIDPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;

export async function writePreviewControl(
  path: string,
  control: Control
): Promise<() => Promise<void>> {
  if (!Value.Check(Control, control)) {
    throw new Error("Invalid preview connection details.");
  }
  // Never overwrite another preview or follow an existing symlink.
  const file = await open(path, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify(control));
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  } finally {
    await file.close();
  }
  return () => rm(path, { force: true });
}

async function readControl(path: string): Promise<Control> {
  // biome-ignore lint/suspicious/noBitwiseOperators: POSIX open flags are a bitmask.
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    // biome-ignore lint/suspicious/noBitwiseOperators: check POSIX group/other permission bits.
    const publicPermissions = stat.mode & 0o077;
    if (
      !stat.isFile() ||
      publicPermissions !== 0 ||
      stat.uid !== process.getuid?.() ||
      stat.size > 4096
    ) {
      throw new Error(
        "Preview connection file must be a small private file owned by this user."
      );
    }
    const value: unknown = JSON.parse(await file.readFile("utf8"));
    if (!Value.Check(Control, value)) {
      throw new Error("Invalid preview connection file.");
    }
    return value;
  } finally {
    await file.close();
  }
}

export async function appendPreview(
  path: string,
  commandID: string
): Promise<void> {
  if (!commandIDPattern.test(commandID)) {
    throw new Error("Expected a UUID command ID.");
  }
  const control = await readControl(path);
  // Host and path are fixed here: a connection file cannot redirect its bearer
  // to another host. The server's ordinary idempotent command API owns delivery.
  const response = await fetch(
    `http://127.0.0.1:${control.port}/v1/sessions/${control.session}/commands`,
    {
      body: JSON.stringify({
        action: { kind: "message", text: "Append preview passages" },
        id: commandID,
      }),
      headers: {
        authorization: `Bearer ${control.token}`,
        "content-type": "application/json",
      },
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }
  );
  if (response.status !== 202) {
    throw new Error(`Preview command returned HTTP ${response.status}.`);
  }
  // Consume the response without printing credentials, arbitrary server text or history.
  await response.arrayBuffer();
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv.length > 3) {
    throw new Error("Usage: preview-append.ts [command-uuid]");
  }
  const id = process.argv[2] || randomUUID();
  console.log(`Preview command ID: ${id}`);
  try {
    await appendPreview(previewControlPath, id);
    console.log("Accepted. Observe the app for the completed reply.");
  } catch {
    console.error(
      `Append not confirmed. No automatic retry. Check the preview is running; if delivery is uncertain, reuse this same ID: just preview-append ${id}`
    );
    process.exitCode = 1;
  }
}
