import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import { type Expression, type Node, parseSync, type Program, Visitor } from "oxc-parser";

const TEST_FILE = /(?:\.(?:test|spec)\.ts$|(?:^|\/)tests?\/)/u;

const REQUEST_MODULES: ReadonlySet<string> = new Set(
  ["@aclx/core/http", "undici"].concat(
    ["http", "https", "http2", "net", "tls"].flatMap((name) => [name, `node:${name}`]),
  ),
);
const HTTP_GLOBALS: ReadonlySet<string> = new Set(["fetch", "Request", "Response", "Headers"]);
const REPLY_PARTS: ReadonlySet<string> = new Set(["status", "statusCode", "headers"]);
const LOWEST_ERROR_STATUS = 400;
const HIGHEST_ERROR_STATUS = 599;

const FAILURE_NAMES: ReadonlySet<string> = new Set([
  "fail",
  "Failed",
  "outcome",
  "httpFail",
  "HTTP_ERRORS",
  "HttpFailure",
]);
const FAILURE_LISTS: ReadonlySet<string> = new Set(["errors", "refusals"]);
const FAILURE_WORDS: ReadonlySet<string> = new Set([
  "NOT_FOUND",
  "AMBIGUOUS",
  "CONFLICT",
  "USER_ACTION_REQUIRED",
  "INVALID_INPUT",
  "AUTH_REQUIRED",
  "PERMISSION_DENIED",
  "RATE_LIMITED",
  "UNAVAILABLE",
  "not_applied",
  "unknown",
  "partial",
  "applied",
]);

const KINDS = ["http", "failures"] as const;
type Kind = (typeof KINDS)[number];

interface Span {
  readonly start: number;
  readonly end: number;
}

interface Mark {
  readonly at: number;
  readonly kind: Kind;
}

interface Unit {
  readonly declares: readonly string[];
  readonly names: ReadonlySet<string>;
  readonly lines: readonly string[];
  readonly kinds: ReadonlySet<Kind>;
}

/**
 * How a project sends its requests, and how many lines of its code are about HTTP and about failures. The README has the
 * rule. `unreadable` names the files that are no valid TypeScript, whose lines are not counted.
 */
export interface CodeCount {
  readonly requests: readonly { readonly file: string; readonly uses: readonly string[] }[];
  readonly lines: Readonly<Record<Kind | "all" | "either", number>>;
  readonly unreadable: readonly string[];
}

function isIn(offset: number, { start, end }: Span): boolean {
  return offset >= start && offset < end;
}

function bodyParts(value: Expression): readonly Span[] {
  if (value.type !== "ArrowFunctionExpression" && value.type !== "FunctionExpression") return [];
  if (value.body === null) return [];
  return value.body.type === "BlockStatement" ? value.body.body : [value.body];
}

interface Commands {
  readonly calls: readonly Span[];
  readonly parts: readonly Span[];
}

function commandsIn(program: Program): Commands {
  const calls: Span[] = [];
  const parts: Span[] = [];
  new Visitor({
    CallExpression: (call) => {
      const {
        callee,
        arguments: [options],
      } = call;
      if (callee.type !== "Identifier" || callee.name !== "defineCommand") return;
      calls.push(call);
      if (options?.type !== "ObjectExpression") return;
      for (const property of options.properties) {
        if (property.type === "Property") parts.push(...bodyParts(property.value));
      }
    },
    Property: (property) => {
      if (property.key.type === "Identifier" && FAILURE_LISTS.has(property.key.name)) {
        parts.push(property);
      }
    },
  }).visit(program);
  return { calls, parts };
}

function declaredBy(statement: Node): readonly string[] {
  if (statement.type === "ExportNamedDeclaration") {
    return statement.declaration === null ? [] : declaredBy(statement.declaration);
  }
  if (statement.type === "VariableDeclaration") {
    return statement.declarations.flatMap(({ id }) => (id.type === "Identifier" ? [id.name] : []));
  }
  const isNamed =
    statement.type === "FunctionDeclaration" ||
    statement.type === "ClassDeclaration" ||
    statement.type === "TSTypeAliasDeclaration" ||
    statement.type === "TSInterfaceDeclaration";
  return isNamed && statement.id !== null ? [statement.id.name] : [];
}

function linesOfCode(text: string, comments: readonly Span[]): readonly number[] {
  const code = comments.reduce(
    (rest, { start, end }) =>
      rest.slice(0, start) + rest.slice(start, end).replaceAll(/[^\n]/gu, " ") + rest.slice(end),
    text,
  );
  return code.split("\n").flatMap((line, index) => (line.trim() === "" ? [] : [index]));
}

interface Marks {
  readonly marks: readonly Mark[];
  readonly names: readonly { readonly at: number; readonly name: string }[];
  readonly callsFetch: boolean;
}

function marksIn(program: Program, imported: ReadonlySet<string>): Marks {
  const marks: Mark[] = [];
  const names: { readonly at: number; readonly name: string }[] = [];
  let callsFetch = false;
  const mark = (at: number, kind: Kind): void => {
    marks.push({ at, kind });
  };
  new Visitor({
    Identifier: ({ name, start }) => {
      names.push({ at: start, name });
      if (FAILURE_NAMES.has(name) || FAILURE_LISTS.has(name)) mark(start, "failures");
      else if (HTTP_GLOBALS.has(name) || imported.has(name)) mark(start, "http");
    },
    CallExpression: ({ callee }) => {
      const called = callee.type === "MemberExpression" ? callee.property : callee;
      if (called.type === "Identifier" && called.name === "fetch") callsFetch = true;
    },
    MemberExpression: ({ property }) => {
      if (property.type === "Identifier" && REPLY_PARTS.has(property.name)) {
        mark(property.start, "http");
      }
    },
    ObjectPattern: ({ properties }) => {
      for (const property of properties) {
        if (property.type !== "Property" || property.key.type !== "Identifier") continue;
        if (REPLY_PARTS.has(property.key.name)) mark(property.start, "http");
      }
    },
    Literal: ({ value, start }) => {
      if (typeof value === "string" && FAILURE_WORDS.has(value)) mark(start, "failures");
      if (
        typeof value === "number" &&
        Number.isInteger(value) &&
        value >= LOWEST_ERROR_STATUS &&
        value <= HIGHEST_ERROR_STATUS
      ) {
        mark(start, "http");
      }
    },
    ThrowStatement: ({ start }) => mark(start, "failures"),
    CatchClause: ({ start }) => mark(start, "failures"),
  }).visit(program);
  return { marks, names, callsFetch };
}

interface FileCount {
  readonly readable: boolean;
  readonly uses: readonly string[];
  readonly units: readonly Unit[];
}

function countFile(file: string, text: string): FileCount {
  const { program, comments, errors, module } = parseSync(file, text);
  if (errors.length > 0) return { readable: false, uses: [], units: [] };

  const imports = module.staticImports.filter(({ moduleRequest }) =>
    REQUEST_MODULES.has(moduleRequest.value),
  );
  const imported = new Set(
    imports.flatMap(({ entries }) =>
      entries.flatMap(({ isType, localName }) => (isType ? [] : [localName.value])),
    ),
  );
  const { marks, names, callsFetch } = marksIn(program, imported);
  const { calls, parts } = commandsIn(program);
  const statements = program.body.filter(({ type }) => type !== "ImportDeclaration");
  const code = linesOfCode(text, comments);
  const lineAt = (offset: number): number => text.slice(0, offset).split("\n").length - 1;

  const unitOf = (span: Span, declares: readonly string[]): Unit => {
    const inner = parts.filter((part) => part !== span && isIn(part.start, span));
    const isOwn = ({ at }: { readonly at: number }): boolean =>
      isIn(at, span) && !inner.some((part) => isIn(at, part));
    const isCommand = calls.some((call) => isIn(call.start, span));
    const [first, last] = [lineAt(span.start), lineAt(span.end)];
    return {
      declares,
      names: new Set(names.filter(isOwn).map(({ name }) => name)),
      lines: code
        .filter((line) => line >= first && line <= last)
        .map((line) => `${file}:${String(line)}`),
      kinds: new Set(isCommand ? [] : marks.filter(isOwn).map(({ kind }) => kind)),
    };
  };
  return {
    readable: true,
    uses: [
      ...new Set([
        ...(callsFetch ? ["fetch"] : []),
        ...imports.map(({ moduleRequest }) => moduleRequest.value),
      ]),
    ].toSorted(),
    units: [
      ...statements.map((statement) => unitOf(statement, declaredBy(statement))),
      ...parts.map((part) => unitOf(part, [])),
    ],
  };
}

function withHelpers(units: readonly Unit[]): readonly Unit[] {
  const next = units.map((unit) => {
    if (unit.declares.length === 0) return unit;
    const users = units.filter(
      (other) => other !== unit && unit.declares.some((name) => other.names.has(name)),
    );
    const shared = KINDS.filter(
      (kind) => users.length > 0 && users.every(({ kinds }) => kinds.has(kind)),
    );
    return shared.every((kind) => unit.kinds.has(kind))
      ? unit
      : { ...unit, kinds: new Set([...unit.kinds, ...shared]) };
  });
  return next.every((unit, index) => unit === units[index]) ? units : withHelpers(next);
}

/** Counts the TypeScript files in `src` of a project, without its tests. */
export async function countCode(project: string): Promise<CodeCount> {
  const source = join(project, "src");
  const files: string[] = [];
  for await (const entry of glob("**/*.ts", { cwd: source })) {
    const file = entry.replaceAll("\\", "/");
    if (!TEST_FILE.test(file)) files.push(file);
  }
  const counted = await Promise.all(
    files.toSorted().map(async (file) => ({
      file,
      ...countFile(file, await readFile(join(source, file), "utf8")),
    })),
  );
  const units = withHelpers(counted.flatMap((entry) => entry.units));
  const linesOf = (matches: (kinds: ReadonlySet<Kind>) => boolean): number =>
    new Set(units.filter(({ kinds }) => matches(kinds)).flatMap(({ lines }) => lines)).size;
  return {
    unreadable: counted.filter(({ readable }) => !readable).map(({ file }) => file),
    requests: counted
      .filter(({ uses }) => uses.length > 0)
      .map(({ file, uses }) => ({ file, uses })),
    lines: {
      all: linesOf(() => true),
      http: linesOf((kinds) => kinds.has("http")),
      failures: linesOf((kinds) => kinds.has("failures")),
      either: linesOf((kinds) => kinds.size > 0),
    },
  };
}
