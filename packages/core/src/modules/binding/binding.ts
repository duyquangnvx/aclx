import { z } from "zod";

import type { InputIssue } from "../envelope/catalog.ts";
import { chooseDelivery, type DeliveryMode } from "./lib/delivery.ts";
import {
  type BindingOptions,
  displayName,
  type Field,
  FILE_SUFFIX,
  planBinding,
  type Shape,
} from "./lib/plan.ts";
import { type RenderedCall, renderCall } from "./lib/render.ts";
import type { FrameworkFlags, Offers } from "./lib/framework.ts";
import { type InputIo, readSources } from "./lib/sources.ts";
import { tokenize } from "./lib/tokenize.ts";
import type { Wire } from "./lib/wire.ts";

export type { DeliveryMode } from "./lib/delivery.ts";
export type { BindingOptions, Shape } from "./lib/plan.ts";
export type { InputIo } from "./lib/sources.ts";
export type { RenderedCall } from "./lib/render.ts";
export type { IdempotencyKey, Offers } from "./lib/framework.ts";

export type Bound = { readonly framework: FrameworkFlags } & (
  | {
      readonly ok: true;
      readonly input: Readonly<Record<string, unknown>>;
      readonly mode: DeliveryMode;
    }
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

export type Bindable = {
  readonly input?: Shape;
  readonly cli?: BindingOptions;
  readonly output: z.core.$ZodType;
};

/** Binds argv after the Command path, the files and stdin it names, to the command's input shape and parses the result, collecting every problem; also checks the delivery flags against its output. */
export async function bindInput(
  command: Bindable,
  argv: readonly string[],
  offers: Offers,
  io: InputIo,
): Promise<Bound> {
  const input = command.input ?? {};
  const plan = planBinding(input, command.cli);
  const tokens = tokenize(plan, argv, offers);
  const { framework } = tokens;
  const sourced = await readSources(tokens, new Set(Object.keys(input)), io);
  const chosen = await chooseDelivery(tokens.delivery, command.output, io.cwd);
  const issues = [...tokens.issues, ...sourced.issues, ...(chosen.ok ? [] : [chosen.issue])];
  if (!sourced.complete) return { ok: false, issues, framework };
  const { document } = sourced;
  const parsed = z.object(input).safeParse(document);
  const failedKeys = new Set(issues.map((issue) => issue.path[0]));
  const all = [
    ...issues,
    ...(parsed.success ? [] : parseIssues(parsed.error, document, plan.fields)).filter(
      (issue) => !failedKeys.has(issue.path[0]),
    ),
  ];
  if (all.length > 0 || !parsed.success || !chosen.ok) {
    return { ok: false, issues: all, framework };
  }
  return { ok: true, input: parsed.data, framework, mode: chosen.mode };
}

/** Renders an Input document after the given leading words (the binary or Command path) as the argv that binds back to it; a value with no argv form makes the whole call `--input -` with the document on stdin. Throws a TypeError on a value that is not JSON. */
export function renderInput(
  input: Shape,
  options: BindingOptions | undefined,
  words: readonly string[],
  document: Readonly<Record<string, unknown>>,
): RenderedCall {
  return renderCall(planBinding(input, options), words, document);
}

/** How one input field binds to argv: its flag (null for a positional), its place among the positionals, alias and file flag, all with their dashes. */
export type FieldBinding = {
  readonly key: string;
  readonly flag: string | null;
  readonly positional: number | null;
  readonly alias: string | null;
  readonly fileFlag: string | null;
  readonly wire: Wire;
  readonly required: boolean;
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
      flag: field.positional ? null : `--${field.flag}`,
      positional: index === -1 ? null : index,
      alias: alias === undefined ? null : `-${alias}`,
      fileFlag: fileFields.has(field) ? `--${field.flag}${FILE_SUFFIX}` : null,
      wire: field.wire,
      required: field.required,
    };
  });
}
