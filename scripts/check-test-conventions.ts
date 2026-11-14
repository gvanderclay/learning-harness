import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export type ConventionException =
  | {
      readonly rule: "offline-session-start";
      readonly file: string;
      readonly scope: string;
      readonly reason: string;
    }
  | {
      readonly rule: "identical-test-file";
      readonly files: readonly string[];
      readonly reason: string;
    };

// Each site/group is grandfathered, not the entire file; removing its violation
// must remove this entry too. Reports are in .scratch/reports/ in the main checkout.
export const grandfathered: readonly ConventionException[] = [
  {
    file: "packages/session/test/probe-source-grounded-gates.test.ts",
    reason:
      "Existing setup bypass awaits test-code-quality.md P2's fail-closed fixture repair.",
    rule: "offline-session-start",
    scope: "newSession",
  },
  {
    file: "packages/session/test/probe-source-grounded-gates.test.ts",
    reason:
      "Historical setup bypass awaits test-code-quality.md P2's sibling fixture repair.",
    rule: "offline-session-start",
    scope: "A10: historical v2 keeps the baseline prompt and tool declarations",
  },
  {
    file: "packages/session/test/probe-source-grounded.test.ts",
    reason:
      "Existing setup bypass awaits test-code-quality.md P2's typed fixture repair.",
    rule: "offline-session-start",
    scope: "newSession",
  },
  {
    files: [
      "packages/pdf-reader/test/helpers/tiny-pdf.ts",
      "packages/session/test/helpers/tiny-pdf.ts",
      "packages/sources/test/helpers/tiny-pdf.ts",
    ],
    reason:
      "Three existing copies await the shared-helper ownership decision in test-code-quality.md P1 and test-guardrails.md R3.",
    rule: "identical-test-file",
  },
];

interface TestFile {
  readonly bytes: Buffer;
  readonly path: string;
}

async function walk(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    (error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
  );
  return (
    await Promise.all(
      entries.map((entry) => {
        const path = resolve(directory, entry.name);
        if (entry.name === "node_modules" || entry.name === ".git") {
          return [];
        }
        return entry.isDirectory() ? walk(path) : [path];
      })
    )
  ).flat();
}

const packageTestPath = /^packages\/[^/]+\/test\//u;
const scriptTestPath = /^scripts\/[^/]+\.test\.ts$/u;

async function testFiles(root: string): Promise<TestFile[]> {
  const paths = (
    await Promise.all([
      walk(resolve(root, "packages")),
      walk(resolve(root, "scripts")),
      walk(resolve(root, "app/Package/Tests")),
    ])
  ).flat();
  const selected = paths.filter((path) => {
    const name = relative(root, path).replaceAll("\\", "/");
    return (
      (packageTestPath.test(name) ||
        scriptTestPath.test(name) ||
        name.startsWith("app/Package/Tests/")) &&
      [".ts", ".swift"].includes(extname(path))
    );
  });
  return Promise.all(
    selected.sort().map(async (path) => ({
      bytes: await readFile(path),
      path: relative(root, path).replaceAll("\\", "/"),
    }))
  );
}

function property(
  node: ts.Node
): { object: ts.Expression; name: string } | undefined {
  if (ts.isPropertyAccessExpression(node)) {
    return { name: node.name.text, object: node.expression };
  }
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
  ) {
    return { name: node.argumentExpression.text, object: node.expression };
  }
  return undefined;
}

function sessionModule(file: string, value: string, root: string): boolean {
  return (
    value === "@learning-harness/session" ||
    (value.startsWith(".") &&
      resolve(dirname(resolve(root, file)), value) ===
        resolve(root, "packages/session/src/index.ts"))
  );
}

// Bind local symbols without loading dependencies or checking the whole project.
// Symbol identity distinguishes a shadowed Sessions parameter from the imported class.
function parsed(source: ts.SourceFile): {
  checker: ts.TypeChecker;
  source: ts.SourceFile;
} {
  const options: ts.CompilerOptions = {
    noLib: true,
    noResolve: true,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) =>
    name === source.fileName ? source : undefined;
  const program = ts.createProgram([source.fileName], options, host);
  return { checker: program.getTypeChecker(), source };
}

type Origin = "module" | "sessions" | undefined;

function importedOrigin(
  declaration: ts.ImportSpecifier | ts.NamespaceImport,
  isModule: (value: string) => boolean
): Origin {
  const imported = ts.isImportSpecifier(declaration)
    ? declaration.parent.parent.parent
    : declaration.parent.parent;
  if (
    !(
      ts.isImportDeclaration(imported) &&
      ts.isStringLiteralLike(imported.moduleSpecifier) &&
      isModule(imported.moduleSpecifier.text)
    )
  ) {
    return undefined;
  }
  if (ts.isNamespaceImport(declaration)) {
    return "module";
  }
  return (declaration.propertyName ?? declaration.name).text === "Sessions"
    ? "sessions"
    : undefined;
}

function bindingOrigin(
  declaration: ts.Declaration,
  checker: ts.TypeChecker,
  isModule: (value: string) => boolean,
  seen: Set<ts.Symbol>
): Origin {
  if (ts.isImportSpecifier(declaration) || ts.isNamespaceImport(declaration)) {
    return importedOrigin(declaration, isModule);
  }
  if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
    return origin(declaration.initializer, checker, isModule, seen);
  }
  if (
    !ts.isBindingElement(declaration) ||
    (declaration.propertyName ?? declaration.name).getText() !== "Sessions"
  ) {
    return undefined;
  }
  const variable = declaration.parent.parent;
  return ts.isVariableDeclaration(variable) &&
    variable.initializer &&
    origin(variable.initializer, checker, isModule, seen) === "module"
    ? "sessions"
    : undefined;
}

function origin(
  node: ts.Node,
  checker: ts.TypeChecker,
  isModule: (value: string) => boolean,
  seen = new Set<ts.Symbol>()
): Origin {
  if (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node)) {
    return origin(node.expression, checker, isModule, seen);
  }
  if (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword
  ) {
    const [argument] = node.arguments;
    return argument &&
      ts.isStringLiteralLike(argument) &&
      isModule(argument.text)
      ? "module"
      : undefined;
  }
  const member = property(node);
  if (
    member?.name === "Sessions" &&
    origin(member.object, checker, isModule, seen) === "module"
  ) {
    return "sessions";
  }
  if (!ts.isIdentifier(node)) {
    return undefined;
  }
  const symbol = checker.getSymbolAtLocation(node);
  if (!symbol || seen.has(symbol)) {
    return undefined;
  }
  seen.add(symbol);
  const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
  if (!declaration) {
    return undefined;
  }
  return bindingOrigin(declaration, checker, isModule, seen);
}

function scope(node: ts.Node): string {
  for (let { parent } = node; parent; parent = parent.parent) {
    if (ts.isFunctionDeclaration(parent) && parent.name) {
      return parent.name.text;
    }
    if (
      ts.isCallExpression(parent) &&
      ts.isIdentifier(parent.expression) &&
      parent.expression.text === "test"
    ) {
      const [name] = parent.arguments;
      if (name && ts.isStringLiteralLike(name)) {
        return name.text;
      }
    }
  }
  return "<module>";
}

const offlineMarker = /^\/\/\s*test-convention-allow\s*(?::(?<reason>.*))?$/u;
const biomeMarker =
  /^\/[/*]\s*biome-ignore(?:-start|-all)?\s+lint\/suspicious\/(?:noFocusedTests|noSkippedTests)\s*(?::(?<reason>.*?))?(?:\*\/)?$/u;

function comments(source: ts.SourceFile): Map<number, string> {
  const result = new Map<number, string>();
  const visit = (node: ts.Node): void => {
    const ranges = [
      ...(ts.getLeadingCommentRanges(source.text, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(source.text, node.end) ?? []),
    ];
    for (const range of ranges) {
      const { line } = source.getLineAndCharacterOfPosition(range.pos);
      result.set(line + 1, source.text.slice(range.pos, range.end));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
}

function starts(source: ts.SourceFile, root: string): ts.CallExpression[] {
  const { checker } = parsed(source);
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const member = property(node.expression);
      if (
        member?.name === "start" &&
        origin(member.object, checker, (value) =>
          sessionModule(source.fileName, value, root)
        ) === "sessions"
      ) {
        calls.push(node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

function exceptionLocation(entry: ConventionException): string {
  return entry.rule === "offline-session-start"
    ? entry.file
    : (entry.files[0] ?? "scripts/check-test-conventions.ts");
}

function checkSource(
  file: TestFile,
  root: string,
  valid: readonly ConventionException[],
  used: Set<ConventionException>,
  problems: string[]
): void {
  if (!file.path.endsWith(".ts")) {
    return;
  }
  const source = ts.createSourceFile(
    file.path,
    file.bytes.toString("utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const markers = comments(source);
  for (const [line, comment] of markers) {
    const marker = offlineMarker.exec(comment) ?? biomeMarker.exec(comment);
    if (marker && !marker.groups?.reason?.trim()) {
      problems.push(
        `${file.path}:${line}: exception-reason: This test suppression has no reason; add a reason after the colon or remove the suppression.`
      );
    }
  }
  if (
    !file.path.startsWith("packages/session/test/") ||
    file.path === "packages/session/test/support.ts"
  ) {
    return;
  }
  for (const call of starts(source, root)) {
    const line =
      source.getLineAndCharacterOfPosition(call.getStart(source)).line + 1;
    const exception = valid.find(
      (entry) =>
        entry.rule === "offline-session-start" &&
        entry.file === file.path &&
        entry.scope === scope(call) &&
        !used.has(entry)
    );
    if (exception) {
      used.add(exception);
      continue;
    }
    if (
      offlineMarker.exec(markers.get(line - 1) ?? "")?.groups?.reason?.trim()
    ) {
      continue;
    }
    problems.push(
      `${file.path}:${line}: offline-session-start: Start sessions with startSessions() from test/support.ts so an omitted web fixture fails closed; for an intentional startup-defaults test, put // test-convention-allow: <reason> immediately before the call.`
    );
  }
}

function checkDuplicates(
  groups: ReadonlyMap<string, string[]>,
  valid: readonly ConventionException[],
  used: Set<ConventionException>,
  problems: string[]
): void {
  for (const group of groups.values()) {
    if (group.length < 2) {
      continue;
    }
    const allowed = new Set<string>();
    for (const entry of valid) {
      if (
        entry.rule === "identical-test-file" &&
        entry.files.length > 1 &&
        entry.files.every((file) => group.includes(file))
      ) {
        used.add(entry);
        for (const file of entry.files) {
          allowed.add(file);
        }
      }
    }
    for (const file of group) {
      if (!allowed.has(file)) {
        problems.push(
          `${file}:1: identical-test-file: This file is byte-identical to ${group.filter((other) => other !== file).join(", ")}; keep one copy in the approved test-support location and import it, or record a reasoned exception in scripts/check-test-conventions.ts.`
        );
      }
    }
  }
}

export async function checkTestConventions(
  root: string,
  exceptions: readonly ConventionException[] = grandfathered
): Promise<readonly string[]> {
  const files = await testFiles(root);
  const problems: string[] = [];
  const used = new Set<ConventionException>();
  const valid = exceptions.filter((entry) => {
    if (entry.reason.trim()) {
      return true;
    }
    problems.push(
      `${exceptionLocation(entry)}:1: exception-reason: The ${entry.rule} allowlist entry needs a reason; explain why it is intentional and which report or decision it waits on.`
    );
    used.add(entry);
    return false;
  });
  const groups = new Map<string, string[]>();
  for (const file of files) {
    const hash = createHash("sha256").update(file.bytes).digest("hex");
    const group = groups.get(hash) ?? [];
    group.push(file.path);
    groups.set(hash, group);
    checkSource(file, root, valid, used, problems);
  }
  checkDuplicates(groups, valid, used, problems);
  for (const entry of valid) {
    if (!used.has(entry)) {
      problems.push(
        `${exceptionLocation(entry)}:1: stale-test-exception: This ${entry.rule} allowlist entry no longer matches a violation; remove it from scripts/check-test-conventions.ts.`
      );
    }
  }
  return problems.sort();
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const problems = await checkTestConventions(process.cwd());
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}
