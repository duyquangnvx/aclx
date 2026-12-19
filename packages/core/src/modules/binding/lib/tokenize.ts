import type { InputIssue } from "../../envelope/catalog.ts";
import { type BindingPlan, displayName, type Field, FILE_SUFFIX } from "./plan.ts";
import { convert } from "./wire.ts";

export const INPUT_FLAG = "--input";

export type Read =
  | { readonly kind: "document"; readonly from: string }
  | { readonly kind: "file"; readonly field: Field; readonly from: string };

export type Tokens = {
  readonly document: Readonly<Record<string, unknown>>;
  readonly issues: readonly InputIssue[];
  readonly named: ReadonlyMap<string, string>;
  readonly reads: readonly Read[];
};

const END_OF_FLAGS = "--";

type State = {
  readonly document: Record<string, unknown>;
  readonly issues: InputIssue[];
  readonly named: Map<string, string>;
  readonly reads: Read[];
};

function put(state: State, field: Field, text: string): void {
  const { wire, key } = field;
  const scalar = wire.kind === "json" ? "json" : wire.scalar;
  const current = state.document[key];
  const items: readonly unknown[] = Array.isArray(current) ? current : [];
  const converted = convert(text, scalar);
  if (!converted.ok) {
    const path = wire.kind === "array" ? [key, items.length] : [key];
    state.issues.push({
      path,
      kind: "invalid",
      message: `${displayName(field)}: ${converted.message}`,
    });
    return;
  }
  state.document[key] = wire.kind === "array" ? [...items, converted.value] : converted.value;
}

function claim(state: State, field: Field, form: string): boolean {
  const earlier = state.named.get(field.key);
  if (earlier === undefined) {
    state.named.set(field.key, form);
    return true;
  }
  if (field.wire.kind === "array" && earlier === form) return true;
  state.issues.push({
    path: [field.key],
    kind: "source_conflict",
    message:
      earlier === form
        ? `${form} is given more than once; it takes a single value`
        : `${earlier} and ${form} both give '${field.key}'; give one`,
  });
  return false;
}

function bindPositionals(state: State, plan: BindingPlan, tokens: readonly string[]): void {
  plan.positionals.forEach((field, index) => {
    const taken =
      field.wire.kind === "array" ? tokens.slice(index) : tokens.slice(index, index + 1);
    if (taken.length > 0) state.named.set(field.key, displayName(field));
    for (const token of taken) put(state, field, token);
  });
  const last = plan.positionals.at(-1);
  const used = last?.wire.kind === "array" ? tokens.length : plan.positionals.length;
  for (const extra of tokens.slice(used)) {
    state.issues.push({ path: [], kind: "invalid", message: `Unexpected argument '${extra}'` });
  }
}

/** Reads argv after the Command path into an Input document by the ADR 0006 grammar, leaving every file and stdin read for later. */
export function tokenize(plan: BindingPlan, argv: readonly string[]): Tokens {
  const state: State = { document: {}, issues: [], named: new Map(), reads: [] };
  const positionals: string[] = [];
  let index = 0;
  const valueOf = (inline: string | undefined, token: string, path: string[]): string | null => {
    const text = inline ?? argv[index];
    if (inline === undefined) index += 1;
    if (text !== undefined) return text;
    state.issues.push({ path, kind: "invalid", message: `${token} expects a value` });
    return null;
  };
  const flag = (
    field: Field,
    negated: boolean,
    inline: string | undefined,
    token: string,
  ): void => {
    const form = `--${field.flag}`;
    const boolean = field.wire.kind === "scalar" && field.wire.scalar === "boolean";
    if (boolean && inline === undefined) {
      if (claim(state, field, form)) state.document[field.key] = !negated;
      return;
    }
    if (negated) {
      state.issues.push({ path: [field.key], kind: "invalid", message: `${token} takes no value` });
      return;
    }
    const text = valueOf(inline, token, [field.key]);
    if (text !== null && claim(state, field, form)) put(state, field, text);
  };
  const file = (field: Field, inline: string | undefined, token: string): void => {
    const from = valueOf(inline, token, [field.key]);
    if (from !== null && claim(state, field, token))
      state.reads.push({ kind: "file", field, from });
  };
  const unknown = (token: string): void => {
    state.issues.push({ path: [], kind: "unknown_flag", message: `Unknown flag '${token}'` });
  };
  while (index < argv.length) {
    const token = argv[index] ?? "";
    index += 1;
    if (token === END_OF_FLAGS) {
      positionals.push(...argv.slice(index));
      break;
    }
    if (token.startsWith("--")) {
      const equals = token.indexOf("=");
      const name = token.slice(2, equals < 0 ? undefined : equals);
      const target = plan.flags.get(name);
      const inline = equals < 0 ? undefined : token.slice(equals + 1);
      if (`--${name}` === INPUT_FLAG) {
        const from = valueOf(inline, INPUT_FLAG, []);
        if (from !== null) state.reads.push({ kind: "document", from });
      } else if (target === undefined) unknown(token);
      else if (target.kind === "file")
        file(target.field, inline, `--${target.field.flag}${FILE_SUFFIX}`);
      else flag(target.field, target.negated, inline, `--${name}`);
    } else if (token.startsWith("-") && token.length > 1) {
      const field = token.length === 2 ? plan.aliases.get(token.slice(1)) : undefined;
      if (field === undefined) unknown(token);
      else flag(field, false, undefined, token);
    } else {
      positionals.push(token);
    }
  }
  bindPositionals(state, plan, positionals);
  return state;
}
