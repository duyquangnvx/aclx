import type { BindingPlan, Field } from "./plan.ts";
import { type FlagForm, INPUT_FLAG, RENDERED_FLAGS } from "./framework.ts";
import type { Scalar } from "../../schema/wire.ts";
import { END_OF_FLAGS } from "../reserved.ts";

export type RenderedCall = {
  readonly argv: readonly string[];
  readonly stdin: string | null;
};

const STDIN = "-";

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function jsonProblemAt(value: unknown, path: string): string | null {
  const problem = (what: string): string =>
    `Expected an Input document of JSON values, got ${what} at ${path}`;
  if (value === null || typeof value === "string" || typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isFinite(value) ? null : problem(String(value));
  if (typeof value !== "object") return problem(typeof value);
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = jsonProblemAt(item, `${path}[${index}]`);
      if (found !== null) return found;
    }
    return null;
  }
  if (!isPlainObject(value)) return problem(`a ${value.constructor.name}`);
  for (const [key, item] of Object.entries(value)) {
    const found = item === undefined ? null : jsonProblemAt(item, `${path}.${key}`);
    if (found !== null) return found;
  }
  return null;
}

/** Names the first value of an Input document that is not JSON, or `null` when every value is. */
export function jsonProblem(document: Readonly<Record<string, unknown>>): string | null {
  return jsonProblemAt(document, "input");
}

function scalarText(value: unknown, scalar: Scalar): string | null {
  if (typeof value !== scalar) return null;
  if (typeof value === "number") return Object.is(value, -0) ? "-0" : String(value);
  return String(value);
}

function valuedWords(flag: string, text: string): string[] {
  return text.startsWith("-") ? [`--${flag}=${text}`] : [`--${flag}`, text];
}

function flagWords(field: Field, value: unknown): string[] | null {
  const { wire, flag, secret } = field;
  if (secret) return null;
  const valued = (text: string): string[] => valuedWords(flag, text);
  if (wire.kind === "json") return value === null ? null : valued(JSON.stringify(value));
  if (wire.kind === "scalar" && wire.scalar === "boolean") {
    if (typeof value !== "boolean") return null;
    return [value ? `--${flag}` : `--no-${flag}`];
  }
  const items = wire.kind === "array" ? value : [value];
  if (!Array.isArray(items) || items.length === 0) return null;
  const texts = items.map((item: unknown) => scalarText(item, wire.scalar));
  if (texts.some((text) => text === null)) return null;
  return texts.flatMap((text) => valued(text ?? ""));
}

function positionalWords(field: Field, value: unknown): string[] | null {
  const { wire } = field;
  if (wire.kind === "json") return null;
  const items = wire.kind === "array" ? value : [value];
  if (!Array.isArray(items) || items.length === 0) return null;
  const texts = items.map((item: unknown) => scalarText(item, wire.scalar));
  return texts.some((text) => text === null) ? null : texts.map((text) => text ?? "");
}

function argvOf(plan: BindingPlan, document: Readonly<Record<string, unknown>>): string[] | null {
  const given = new Map(Object.entries(document).filter(([, value]) => value !== undefined));
  const known = new Set(plan.fields.map((field) => field.key));
  if ([...given.keys()].some((key) => !known.has(key))) return null;
  const flags: string[] = [];
  for (const field of plan.fields.filter((each) => !each.positional && given.has(each.key))) {
    const words = flagWords(field, given.get(field.key));
    if (words === null) return null;
    flags.push(...words);
  }
  const positionals: string[] = [];
  for (const [index, field] of plan.positionals.entries()) {
    if (!given.has(field.key)) {
      if (plan.positionals.slice(index).some((later) => given.has(later.key))) return null;
      break;
    }
    const words = positionalWords(field, given.get(field.key));
    if (words === null) return null;
    positionals.push(...words);
  }
  const guarded = positionals.some((word) => word.startsWith("-"));
  return [...flags, ...(guarded ? [END_OF_FLAGS] : []), ...positionals];
}

function isRenderedFlag(key: string): key is keyof typeof RENDERED_FLAGS {
  return Object.hasOwn(RENDERED_FLAGS, key);
}

const FORM_TYPES: { readonly [T in FlagForm["takes"]]: string } = {
  switch: "boolean",
  text: "string",
  number: "number",
  list: "list of strings",
};

const LIST_SEPARATOR = ",";

function formText(form: FlagForm, value: unknown): string | boolean | null {
  switch (form.takes) {
    case "switch":
      return typeof value === "boolean" ? value : null;
    case "text":
      return typeof value === "string" ? value : null;
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? String(value) : null;
    case "list":
      return Array.isArray(value) && value.every((item) => typeof item === "string")
        ? value.join(LIST_SEPARATOR)
        : null;
  }
}

function formWords(key: string, form: FlagForm, value: unknown): string[] {
  const text = formText(form, value);
  if (text === null) {
    const expected = FORM_TYPES[form.takes];
    throw new TypeError(`Expected flags.${key} to be a ${expected}, got ${JSON.stringify(value)}`);
  }
  if (typeof text === "string") return valuedWords(form.name, text);
  return text ? [`--${form.name}`] : [];
}

function frameworkWords(flags: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(flags).flatMap(([key, value]) => {
    if (!isRenderedFlag(key)) {
      const known = Object.keys(RENDERED_FLAGS).join(", ");
      throw new TypeError(`Expected flags among ${known}, got '${key}'`);
    }
    return value === undefined ? [] : formWords(key, RENDERED_FLAGS[key], value);
  });
}

/** Renders an Input document as the argv that binds back to it, or as `--input -` with the document on stdin when a value has no argv form. */
export function renderCall(
  plan: BindingPlan,
  words: readonly string[],
  document: Readonly<Record<string, unknown>>,
  flags: Readonly<Record<string, unknown>> = {},
): RenderedCall {
  const problem = jsonProblem(document);
  if (problem !== null) throw new TypeError(problem);
  const leading = [...words, ...frameworkWords(flags)];
  const argv = argvOf(plan, document);
  if (argv !== null) return { argv: [...leading, ...argv], stdin: null };
  return { argv: [...leading, INPUT_FLAG, STDIN], stdin: `${JSON.stringify(document)}\n` };
}
