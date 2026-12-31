import { z } from "zod";

import type { Idempotency, InputIssue } from "../envelope/catalog.ts";
import type { HandlerIssue, JudgedFlag } from "../envelope/fail.ts";
import { collectionOf } from "../schema/collection.ts";
import { resourceTypeOf } from "../schema/resource.ts";
import { chooseDelivery, type DeliveryMode } from "./lib/delivery.ts";
import { chooseListing, type Listing } from "./lib/listing.ts";
import {
  type BindingOptions,
  type BindingPlan,
  displayName,
  type Field,
  fileFlagOf,
  planBinding,
  type Shape,
  wireSchemaOf,
} from "./lib/plan.ts";
import { leadsIntoInput } from "./lib/input-path.ts";
import { type Path, resolveInput, stdinClaimsIn, wireShapeOf } from "../schema/resolve.ts";
import { type RenderedCall, renderCall } from "./lib/render.ts";
export { bashLine } from "./lib/bash.ts";
export { jsonProblem } from "./lib/render.ts";
import type { FrameworkFlags, Offers, ProfileOffer } from "./lib/framework.ts";
import { formOf, type InputIo, readSources } from "./lib/sources.ts";
import { type Read, STDIN, tokenize, type Tokens } from "./lib/tokenize.ts";
import type { Wire } from "../schema/wire.ts";
import { createSecrets, type Secrets } from "../secrets/secrets.ts";

export type { DeliveryMode } from "./lib/delivery.ts";
export type { Listing } from "./lib/listing.ts";
export type { BindingOptions, Shape } from "./lib/plan.ts";
export type { InputIo } from "./lib/sources.ts";
export type { RenderedCall } from "./lib/render.ts";
export type { IdempotencyKey, ProfileOffer } from "./lib/framework.ts";
export type { Timeout } from "./lib/timeout.ts";
export { debugIn, timeoutIn } from "./lib/before-binding.ts";

export type Bound =
  | {
      readonly ok: true;
      readonly input: Readonly<Record<string, unknown>>;
      readonly mode: DeliveryMode;
      readonly listing: Listing | undefined;
    }
  | { readonly ok: false; readonly issues: readonly InputIssue[] };

/** Throws when an input shape and its Binding options do not give each field one argv form of its own. */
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

function topName([top]: Path, fields: readonly Field[]): string {
  const field = fields.find((each) => each.key === top);
  return field === undefined ? `'${String(top)}'` : displayName(field);
}

function invalidField(path: Path, message: string, fields: readonly Field[]): InputIssue {
  return { path, kind: "invalid", message: `${topName(path, fields)}: ${message}` };
}

function parseIssues(
  error: z.ZodError,
  document: unknown,
  fields: readonly Field[],
  secrets: Secrets,
): InputIssue[] {
  return error.issues.map((issue) => {
    const secret = fields.find((field) => field.secret && field.key === issue.path[0]);
    if (secret !== undefined && valueAt(document, [secret.key]) !== undefined) {
      return invalidField([secret.key], secrets.hide(issue.message), fields);
    }
    const path = issue.path.map((key) => (typeof key === "symbol" ? String(key) : key));
    const name = topName(path, fields);
    if (valueAt(document, issue.path) === undefined) {
      return {
        path,
        kind: "missing",
        message: `Missing ${path.length === 1 ? name : `${name} at ${path.join(".")}`}`,
      };
    }
    return invalidField(path, issue.message, fields);
  });
}

export type Judged =
  | { readonly ok: true; readonly issues: readonly InputIssue[] }
  | { readonly ok: false; readonly misplaced: string };

/** Words the problems a handler or a plan found as Binding words its own, or names the first one that is about neither the input nor one of `flags`, the Framework flags whose value the caller gave to that call. */
export function judgedIssues(
  command: Bindable,
  found: readonly HandlerIssue[],
  flags: readonly JudgedFlag[],
  secrets: Secrets,
): Judged {
  const input = command.input ?? {};
  const { fields } = planBinding(input, command.cli);
  const schema = wireSchemaOf(input);
  const issues: InputIssue[] = [];
  for (const { path, flag, message: given } of found) {
    const message = secrets.hide(given);
    if (path === undefined) {
      if (!flags.includes(flag)) return { ok: false, misplaced: `flag '${flag}'` };
      issues.push({ path: [], kind: "invalid", message: `--${flag}: ${message}` });
    } else {
      if (!leadsIntoInput(schema, path)) {
        return { ok: false, misplaced: `path ${JSON.stringify(path)}` };
      }
      issues.push(invalidField(path, message, fields));
    }
  }
  return { ok: true, issues };
}

function spooling(mode: DeliveryMode, listing: Listing): readonly InputIssue[] {
  if (mode.kind !== "stdout" || listing.paging === undefined || listing.paging.all) return [];
  return [
    {
      path: [],
      kind: "invalid",
      message: "--output - on a paginated Collection needs --all, so that stdout holds every item",
    },
  ];
}

function once<T>(read: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return async () => {
    pending ??= read();
    return pending;
  };
}

function nameAt(path: Path, fields: readonly Field[]): string {
  const name = topName(path, fields);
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

/** Parses an Input document with the input shape's wire schema, as Binding does before resolving Resource types: each Resource field holds its unresolved wire value. */
export function parseWire(
  input: Shape,
  document: Readonly<Record<string, unknown>>,
): z.ZodSafeParseResult<Readonly<Record<string, unknown>>> {
  return z.object(wireShapeOf(input)).safeParse(document);
}

/** Whether an Input document passes the input shape's wire parse, as Binding's parse sees it before resolving Resource types. */
export function parsesAsInput(input: Shape, document: Readonly<Record<string, unknown>>): boolean {
  return parseWire(input, document).success;
}

export type Bindable = {
  readonly input?: Shape;
  readonly cli?: BindingOptions;
  readonly output: z.core.$ZodType;
  readonly execution: { readonly idempotency?: Idempotency };
  readonly plan?: unknown;
};

/** An argv read against a command's declaration: its Framework flags are known, while the files and stdin it names are still unread and its problems unreported. */
export type ReadArgv = {
  readonly framework: FrameworkFlags;
  readonly command: Bindable;
  readonly plan: BindingPlan;
  readonly tokens: Tokens;
};

function offersOf(command: Bindable, profile: ProfileOffer): Offers {
  const spec = collectionOf(command.output);
  return {
    dryRun: command.plan !== undefined,
    idempotencyKey: command.execution.idempotency === "keyed",
    output: spec !== undefined || resourceTypeOf(command.output) !== undefined,
    value: spec === undefined,
    fields: spec !== undefined,
    paging: spec?.pagination !== undefined,
    profile,
  };
}

/** Reads argv after the Command path; `bindInput` does the rest. The command's declaration says which Framework flags it takes, except `--profile`, which depends on the CLI. */
export function readArgv(
  command: Bindable,
  argv: readonly string[],
  profile: ProfileOffer,
): ReadArgv {
  const plan = planBinding(command.input ?? {}, command.cli);
  const tokens = tokenize(plan, argv, offersOf(command, profile));
  return { framework: tokens.framework, command, plan, tokens };
}

type Parsed =
  | {
      readonly ok: true;
      readonly parsed: Readonly<Record<string, unknown>>;
      readonly mode: DeliveryMode;
      readonly listing: Listing | undefined;
      readonly stdin: () => Promise<Uint8Array<ArrayBuffer>>;
    }
  | { readonly ok: false; readonly issues: readonly InputIssue[] };

async function parseInput(read: ReadArgv, io: InputIo, secrets: Secrets): Promise<Parsed> {
  const { command, plan, tokens, framework } = read;
  const input = command.input ?? {};
  const stdin = once(async () => io.stdin.bytes());
  const sourced = await readSources(tokens, plan, {
    cwd: io.cwd,
    stdin: { bytes: stdin },
  });
  const chosen = await chooseDelivery(tokens.delivery, command.output, io.cwd);
  const spec = collectionOf(command.output);
  const listed =
    spec === undefined ? undefined : chooseListing(tokens.listing, framework.all, spec);
  const issues = [
    ...tokens.issues,
    ...sourced.issues,
    ...(chosen.ok ? [] : [chosen.issue]),
    ...(listed === undefined || listed.ok ? [] : listed.issues),
    ...(chosen.ok && listed?.ok === true ? spooling(chosen.mode, listed.listing) : []),
  ];
  if (!sourced.complete) return { ok: false, issues };
  const { document } = sourced;
  const secretKeys = plan.fields.filter((field) => field.secret).map((field) => field.key);
  for (const key of secretKeys) secrets.note(document[key]);
  const parsed = parseWire(input, document);
  if (parsed.success) for (const key of secretKeys) secrets.note(parsed.data[key]);
  const failedKeys = new Set(issues.map((issue) => issue.path[0]));
  const all = [
    ...issues,
    ...(parsed.success ? [] : parseIssues(parsed.error, document, plan.fields, secrets)).filter(
      (issue) => !failedKeys.has(issue.path[0]),
    ),
  ];
  if (all.length > 0 || !parsed.success || !chosen.ok || listed?.ok === false) {
    return { ok: false, issues: all };
  }
  const conflict = stdinConflict(tokens.reads, stdinClaimsIn(parsed.data), plan.fields);
  if (conflict !== null) return { ok: false, issues: [conflict] };
  return {
    ok: true,
    parsed: parsed.data,
    mode: chosen.mode,
    listing: listed?.listing,
    stdin,
  };
}

/** Binds an argv, the files and stdin it names, to the command's input shape, parses the result and resolves its Resource types, collecting every problem; also checks the delivery flags against its output. Notes the value of each Secret field in `secrets` before any code of the app sees it. */
export async function bindInput(read: ReadArgv, io: InputIo, secrets: Secrets): Promise<Bound> {
  const bound = await parseInput(read, io, secrets);
  if (!bound.ok) return bound;
  const { mode, listing, stdin } = bound;
  const resolved = await resolveInput(bound.parsed, { cwd: io.cwd, stdin });
  if (!resolved.ok) {
    const unresolvable = resolved.failures.map(({ path, message }): InputIssue => ({
      path,
      kind: "unresolvable",
      message: `${nameAt(path, read.plan.fields)}: ${message}`,
    }));
    return { ok: false, issues: unresolvable };
  }
  return { ok: true, input: resolved.input, mode, listing };
}

/** Binds argv like `bindInput` but stops after the wire parse and the stdin claim check, so each Resource field holds its unresolved wire value, equal to what the same parse gives for the Input document directly. */
export async function bindUnresolved(read: ReadArgv, io: InputIo): Promise<Bound> {
  const bound = await parseInput(read, io, createSecrets());
  if (!bound.ok) return bound;
  const { mode, listing } = bound;
  return { ok: true, input: bound.parsed, mode, listing };
}

/** Renders an Input document after the given leading words (the binary or Command path) and the given Framework flags as the argv that binds back to it; a value with no argv form makes the whole call `--input -` with the document on stdin. Throws a TypeError on a value that is not JSON, and on a flag that is not one of `RenderedFlags` or has the wrong type. */
export function renderInput(
  input: Shape,
  options: BindingOptions | undefined,
  words: readonly string[],
  document: Readonly<Record<string, unknown>>,
  flags?: Readonly<Record<string, unknown>>,
): RenderedCall {
  return renderCall(planBinding(input, options), words, document, flags);
}

/** Renders an Example as `renderInput` does, for a reader: a Secret field's value is replaced by its file form with a made-up path. */
export function renderExample(
  input: Shape,
  options: BindingOptions | undefined,
  words: readonly string[],
  document: Readonly<Record<string, unknown>>,
): RenderedCall {
  const plan = planBinding(input, options);
  const inFiles = plan.fields.filter(
    ({ key, secret }) => secret && typeof document[key] === "string",
  );
  const keys = new Set(inFiles.map((field) => field.key));
  const rest = Object.fromEntries(Object.entries(document).filter(([key]) => !keys.has(key)));
  const files = inFiles.flatMap((field) => [fileFlagOf(field), `${field.flag}.txt`]);
  return renderCall(plan, [...words, ...files], rest);
}

/** How one input field binds to argv: its flag (null for a positional and for a Secret field), its place among the positionals, alias and file flag, all with their dashes. */
export type FieldBinding = {
  readonly key: string;
  readonly flag: string | null;
  readonly positional: number | null;
  readonly alias: string | null;
  readonly fileFlag: string | null;
  readonly wire: Wire;
  readonly required: boolean;
  readonly secret: boolean;
};

/** The argv form of every field of an input shape, in declaration order. */
export function describeBinding(
  input: Shape,
  options: BindingOptions | undefined,
): readonly FieldBinding[] {
  const plan = planBinding(input, options);
  const fileFields = new Set(
    [...plan.flags.values()]
      .filter((target) => target.kind === "file")
      .map((target) => target.field),
  );
  const aliases = new Map([...plan.aliases].map(([letter, field]) => [field, letter]));
  return plan.fields.map((field) => {
    const index = plan.positionals.indexOf(field);
    const alias = aliases.get(field);
    return {
      key: field.key,
      flag: field.positional || field.secret ? null : `--${field.flag}`,
      positional: index === -1 ? null : index,
      alias: alias === undefined ? null : `-${alias}`,
      fileFlag: fileFields.has(field) ? fileFlagOf(field) : null,
      wire: field.wire,
      required: field.required,
      secret: field.secret,
    };
  });
}
