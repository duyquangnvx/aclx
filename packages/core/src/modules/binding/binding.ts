import { z } from "zod";

import type { InputIssue } from "../envelope/catalog.ts";
import { collectionOf } from "../schema/collection.ts";
import { chooseDelivery, type DeliveryMode } from "./lib/delivery.ts";
import { chooseListing, type Listing } from "./lib/listing.ts";
import {
  type BindingOptions,
  displayName,
  type Field,
  planBinding,
  type Shape,
} from "./lib/plan.ts";
import { type RenderedCall, renderCall } from "./lib/render.ts";
import type { FrameworkFlags, Offers } from "./lib/framework.ts";
import { type InputIo, readSources } from "./lib/sources.ts";
import { tokenize } from "./lib/tokenize.ts";

export type { DeliveryMode } from "./lib/delivery.ts";
export type { Listing } from "./lib/listing.ts";
export type { BindingOptions, Shape } from "./lib/plan.ts";
export type { InputIo } from "./lib/sources.ts";
export type { RenderedCall } from "./lib/render.ts";
export type { IdempotencyKey, Offers } from "./lib/framework.ts";

export type Bound = { readonly framework: FrameworkFlags } & (
  | {
      readonly ok: true;
      readonly input: Readonly<Record<string, unknown>>;
      readonly mode: DeliveryMode;
      readonly listing: Listing | undefined;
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
  if (all.length > 0 || !parsed.success || !chosen.ok || listed?.ok === false) {
    return { ok: false, issues: all, framework };
  }
  return {
    ok: true,
    input: parsed.data,
    framework,
    mode: chosen.mode,
    listing: listed?.listing,
  };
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
