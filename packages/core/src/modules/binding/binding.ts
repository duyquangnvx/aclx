import { z } from "zod";

import type { InputIssue } from "../envelope/catalog.ts";
import {
  type BindingOptions,
  displayName,
  type Field,
  planBinding,
  type Shape,
} from "./lib/plan.ts";
import { type Path, resolveInput, stdinClaimsIn, wireShapeOf } from "../schema/resolve.ts";
import type { FrameworkFlags } from "./lib/framework.ts";
import { formOf, type InputIo, readSources } from "./lib/sources.ts";
import { type Read, STDIN, tokenize } from "./lib/tokenize.ts";

export type { BindingOptions, Shape } from "./lib/plan.ts";
export type { InputIo } from "./lib/sources.ts";

export type Bound = { readonly framework: FrameworkFlags } & (
  | { readonly ok: true; readonly input: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly issues: readonly InputIssue[] }
);

/** Throws when an input shape and its Binding options break a rule of ADR 0006. */
export function checkBinding(input: Shape, options?: BindingOptions): void {
  planBinding(input, options);
}

function valueAt(document: unknown, path: readonly PropertyKey[]): unknown {
  let value = document;
  for (const key of path) {
    if (typeof value !== "object" || value === null) return undefined;
    const next: unknown = Reflect.get(value, key);
    value = next;
  }
  return value;
}

function parseIssues(error: z.ZodError, document: unknown, fields: readonly Field[]): InputIssue[] {
  return error.issues.map((issue) => {
    const path = issue.path.map((key) => (typeof key === "symbol" ? String(key) : key));
    const [top] = path;
    const field = fields.find((each) => each.key === top);
    const name = field === undefined ? `'${String(top)}'` : displayName(field);
    if (valueAt(document, issue.path) === undefined) {
      return {
        path,
        kind: "missing",
        message: `Missing ${path.length === 1 ? name : `${name} at ${path.join(".")}`}`,
      };
    }
    return { path, kind: "invalid", message: `${name}: ${issue.message}` };
  });
}

function once<T>(read: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return async () => {
    pending ??= read();
    return pending;
  };
}

function nameAt(path: Path, fields: readonly Field[]): string {
  const [top] = path;
  const field = fields.find((each) => each.key === top);
  const name = field === undefined ? `'${String(top)}'` : displayName(field);
  return path.length === 1 ? name : `${name} at ${path.join(".")}`;
}

function stdinConflict(
  reads: readonly Read[],
  claims: readonly Path[],
  fields: readonly Field[],
): InputIssue | null {
  const binding = reads.filter((read) => read.kind !== "resource" && read.from === STDIN);
  if (binding.length + claims.length < 2) return null;
  const forms = [...binding.map(formOf), ...claims.map((path) => nameAt(path, fields))];
  return {
    path: [],
    kind: "source_conflict",
    message: `Only one argument may read stdin ('-'), got ${forms.join(" and ")}`,
  };
}

/** Binds argv after the Command path, the files and stdin it names, to the input shape, parses the result and resolves its Resource types, collecting every problem. */
export async function bindInput(
  input: Shape,
  options: BindingOptions | undefined,
  argv: readonly string[],
  io: InputIo,
): Promise<Bound> {
  const plan = planBinding(input, options);
  const tokens = tokenize(plan, argv);
  const { framework } = tokens;
  const stdin = once(async () => io.stdin.bytes());
  const sourced = await readSources(tokens, new Set(Object.keys(input)), {
    cwd: io.cwd,
    stdin: { bytes: stdin },
  });
  const issues = [...tokens.issues, ...sourced.issues];
  if (!sourced.complete) return { ok: false, issues, framework };
  const { document } = sourced;
  const parsed = z.object(wireShapeOf(input)).safeParse(document);
  const failedKeys = new Set(issues.map((issue) => issue.path[0]));
  const all = [
    ...issues,
    ...(parsed.success ? [] : parseIssues(parsed.error, document, plan.fields)).filter(
      (issue) => !failedKeys.has(issue.path[0]),
    ),
  ];
  if (all.length > 0 || !parsed.success) return { ok: false, issues: all, framework };
  const conflict = stdinConflict(tokens.reads, stdinClaimsIn(parsed.data), plan.fields);
  if (conflict !== null) return { ok: false, issues: [conflict], framework };
  const resolved = await resolveInput(parsed.data, { cwd: io.cwd, stdin });
  if (!resolved.ok) {
    const unresolvable = resolved.failures.map(({ path, message }): InputIssue => ({
      path,
      kind: "unresolvable",
      message: `${nameAt(path, plan.fields)}: ${message}`,
    }));
    return { ok: false, issues: unresolvable, framework };
  }
  return { ok: true, input: resolved.input, framework };
}
