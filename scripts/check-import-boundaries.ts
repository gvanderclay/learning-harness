import { readdir, readFile } from "node:fs/promises";
import {
  dirname,
  extname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import ts from "typescript";

interface WorkspacePackage {
  readonly dependencies: ReadonlySet<string>;
  readonly directory: string;
  readonly name: string;
}

const ManifestSchema = Type.Object({
  dependencies: Type.Optional(Type.Record(Type.String(), Type.String())),
  name: Type.String({ minLength: 1 }),
});
type Manifest = Static<typeof ManifestSchema>;

async function readManifest(path: string): Promise<Manifest> {
  const value: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!Value.Check(ManifestSchema, value)) {
    throw new Error(`Invalid workspace package manifest: ${path}`);
  }
  return value;
}

const sourceExtensions = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      if (entry.name === "node_modules" || entry.name === ".git") {
        return [];
      }
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        return sourceFiles(path);
      }
      return sourceExtensions.has(extname(path)) ? [path] : [];
    })
  );
  return files.flat();
}

function contains({
  directory,
  path,
}: {
  readonly directory: string;
  readonly path: string;
}): boolean {
  const pathFromDirectory = relative(directory, path);
  return (
    pathFromDirectory === "" ||
    !(
      pathFromDirectory === ".." ||
      pathFromDirectory.startsWith(`..${sep}`) ||
      isAbsolute(pathFromDirectory)
    )
  );
}

function specifier(node: ts.Node): ts.StringLiteralLike | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    const value = node.moduleSpecifier;
    return value && ts.isStringLiteralLike(value) ? value : undefined;
  }
  if (
    ts.isImportTypeNode(node) &&
    ts.isLiteralTypeNode(node.argument) &&
    ts.isStringLiteralLike(node.argument.literal)
  ) {
    return node.argument.literal;
  }
  if (
    ts.isImportEqualsDeclaration(node) &&
    ts.isExternalModuleReference(node.moduleReference)
  ) {
    const value = node.moduleReference.expression;
    return value && ts.isStringLiteralLike(value) ? value : undefined;
  }
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))
  ) {
    const [value] = node.arguments;
    return value && ts.isStringLiteralLike(value) ? value : undefined;
  }
  return undefined;
}

function violation({
  value,
  file,
  owner,
  packages,
}: {
  readonly value: string;
  readonly file: string;
  readonly owner: WorkspacePackage;
  readonly packages: readonly WorkspacePackage[];
}): string | undefined {
  if (value.startsWith("@learning-harness/")) {
    const name = value.split("/").slice(0, 2).join("/");
    if (value !== name) {
      return `workspace subpath import "${value}" is forbidden`;
    }
    if (!owner.dependencies.has(name)) {
      return `workspace import "${name}" is not declared in ${owner.name} dependencies`;
    }
    return undefined;
  }
  if (value.startsWith(".") || isAbsolute(value) || value.startsWith("file:")) {
    const target = value.startsWith("file:")
      ? fileURLToPath(value)
      : resolve(dirname(file), value);
    const other = packages.find(
      (candidate) =>
        candidate !== owner &&
        contains({ directory: candidate.directory, path: target })
    );
    if (other) {
      return `cross-package path import "${value}" reaches ${other.name}`;
    }
  }
  return undefined;
}

export async function checkImportBoundaries(
  root: string
): Promise<readonly string[]> {
  const directory = resolve(root, "packages");
  const entries = await readdir(directory, { withFileTypes: true });
  const packages: WorkspacePackage[] = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory() && entry.name !== "node_modules")
      .map(async (entry) => {
        const packageDirectory = resolve(directory, entry.name);
        const manifest = await readManifest(
          resolve(packageDirectory, "package.json")
        );
        return {
          dependencies: new Set(Object.keys(manifest.dependencies ?? {})),
          directory: packageDirectory,
          name: manifest.name,
        };
      })
  );
  const problems: string[] = [];
  await Promise.all(
    packages.map(async (owner) => {
      const files = await sourceFiles(owner.directory);
      await Promise.all(
        files.map(async (file) => {
          const source = ts.createSourceFile(
            file,
            await readFile(file, "utf8"),
            ts.ScriptTarget.Latest,
            true
          );
          const visit = (node: ts.Node): void => {
            const value = specifier(node);
            if (value) {
              const problem = violation({
                file,
                owner,
                packages,
                value: value.text,
              });
              if (problem) {
                const { line } = source.getLineAndCharacterOfPosition(
                  value.getStart(source)
                );
                problems.push(
                  `${relative(root, file)}:${line + 1}: ${problem}`
                );
              }
            }
            ts.forEachChild(node, visit);
          };
          visit(source);
        })
      );
    })
  );
  return problems.sort();
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const problems = await checkImportBoundaries(process.cwd());
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}
