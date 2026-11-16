// Copied from LearnHarness cb25c8e, src/agent/claude-code/binary.ts (AGPL-3.0).
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { type PlatformPath, posix, win32 } from "node:path";

interface BinaryLookup {
  cwd?: string;
  env: Record<string, string | undefined>;
  homeDir: string;
  isExecutable: (path: string) => boolean;
  platform: NodeJS.Platform;
}

interface SearchSpec {
  knownDirs: string[];
  names: string[];
  paths: PlatformPath;
}

function getWindowsSearchSpec(
  env: BinaryLookup["env"],
  homeDir: string
): SearchSpec {
  const paths = win32;
  const appData = env.APPDATA ?? paths.join(homeDir, "AppData", "Roaming");

  return {
    knownDirs: [
      paths.join(homeDir, ".local", "bin"),
      paths.join(homeDir, ".claude", "local"),
      env.npm_config_prefix ?? paths.join(appData, "npm"),
    ],
    // Direct spawn deliberately uses no shell. A .cmd-only npm install
    // is not runnable and must not count as an available provider.
    names: ["claude.exe"],
    paths,
  };
}

function getPosixSearchSpec(
  env: BinaryLookup["env"],
  homeDir: string
): SearchSpec {
  const paths = posix;
  const npmBin = env.npm_config_prefix
    ? paths.join(env.npm_config_prefix, "bin")
    : paths.join(homeDir, ".npm-global", "bin");

  return {
    knownDirs: [
      paths.join(homeDir, ".local", "bin"),
      paths.join(homeDir, ".claude", "local"),
      npmBin,
      "/opt/homebrew/bin",
      "/usr/local/bin",
      // Nix (home-manager with useUserPackages, standalone home-manager /
      // nix profile, NixOS/nix-darwin system packages). These are only on
      // PATH after shell init, so desktop launches never see them.
      ...(env.USER
        ? [paths.join("/etc/profiles/per-user", env.USER, "bin")]
        : []),
      paths.join(homeDir, ".nix-profile", "bin"),
      "/run/current-system/sw/bin",
    ],
    names: ["claude"],
    paths,
  };
}

export function resolveClaudeBinary({
  env,
  platform,
  homeDir,
  cwd = process.cwd(),
  isExecutable,
}: BinaryLookup): string | null {
  const { paths, names, knownDirs } =
    platform === "win32"
      ? getWindowsSearchSpec(env, homeDir)
      : getPosixSearchSpec(env, homeDir);

  const pathDirs = (env.PATH ?? "").split(paths.delimiter).filter(Boolean);

  for (const name of names) {
    for (const dir of [...pathDirs, ...knownDirs]) {
      // Discovery is relative to the server cwd; probes/model work use
      // different directories and must receive the same absolute identity.
      const candidate = paths.resolve(cwd, dir, name);
      if (isExecutable(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

function isExecutableFile(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function getClaudeBinary(): string | null {
  return resolveClaudeBinary({
    env: process.env,
    homeDir: homedir(),
    isExecutable: isExecutableFile,
    platform: process.platform,
  });
}
