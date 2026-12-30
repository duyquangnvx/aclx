import { didYouMean } from "../../command-tree/did-you-mean.ts";
import type { InputIssue } from "../../envelope/catalog.ts";
import { END_OF_FLAGS, isReservedName } from "../reserved.ts";
import {
  type DeliveryFlags,
  FORMATS,
  type FrameworkFlag,
  frameworkFlag,
  frameworkFlagsFor,
  type FrameworkFlags,
  KEY_RULE,
  type ListingFlags,
  type Offers,
  parseIdempotencyKey,
} from "./framework.ts";
import { parseTimeout, TIMEOUT_RULE } from "./timeout.ts";
import { type BindingPlan, displayName, type Field, fileFlagOf } from "./plan.ts";
import { convert, type Converted } from "../../schema/wire.ts";

export type Read =
  | { readonly kind: "document"; readonly from: string }
  | { readonly kind: "file"; readonly field: Field; readonly from: string }
  | { readonly kind: "resource"; readonly field: Field; readonly from: typeof STDIN };

export type Tokens = {
  readonly document: Readonly<Record<string, unknown>>;
  readonly issues: readonly InputIssue[];
  readonly named: ReadonlyMap<string, string>;
  readonly reads: readonly Read[];
  readonly framework: FrameworkFlags;
  readonly delivery: DeliveryFlags;
  readonly listing: ListingFlags;
};

export const STDIN = "-";

const ALIAS_LENGTH = "-x".length;

function fileFormOf(field: Field): string {
  return `${fileFlagOf(field)} <path|->`;
}

type State = {
  readonly document: Record<string, unknown>;
  readonly issues: InputIssue[];
  readonly named: Map<string, string>;
  readonly reads: Read[];
  readonly given: Set<string>;
  readonly framework: { -readonly [K in keyof FrameworkFlags]: FrameworkFlags[K] };
  readonly delivery: { -readonly [K in keyof DeliveryFlags]: DeliveryFlags[K] };
  readonly listing: { -readonly [K in keyof ListingFlags]: ListingFlags[K] };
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
  if (field.claimsStdin && text === STDIN)
    state.reads.push({ kind: "resource", field, from: STDIN });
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
  for (const [index, extra] of tokens.entries()) {
    if (index < used) continue;
    const shown = plan.hasSecret
      ? `${index + 1}, not shown because it may be a secret`
      : `'${extra}'`;
    state.issues.push({ path: [], kind: "invalid", message: `Unexpected argument ${shown}` });
  }
}

/** Reads argv after the Command path into an Input document, leaving every file and stdin read for later. */
export function tokenize(plan: BindingPlan, argv: readonly string[], offers: Offers): Tokens {
  const state: State = {
    document: {},
    issues: [],
    named: new Map(),
    reads: [],
    given: new Set(),
    framework: {
      yes: false,
      verbose: false,
      debug: false,
      dryRun: false,
      idempotencyKey: undefined,
      all: false,
      timeout: undefined,
      profile: undefined,
    },
    delivery: { value: undefined, output: undefined },
    listing: { fields: undefined, limit: undefined, cursor: undefined },
  };
  const positionals: string[] = [];
  let index = 0;
  const value = (inline: string | undefined): string | undefined => {
    if (inline !== undefined) return inline;
    const next = argv[index];
    if (next === undefined || next === END_OF_FLAGS) return undefined;
    index += 1;
    return next;
  };
  const valueOf = (inline: string | undefined, token: string, path: string[]): string | null => {
    const text = value(inline);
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
  const refuse = (field: Field, inline: string | undefined): void => {
    value(inline);
    state.issues.push({
      path: [field.key],
      kind: "invalid",
      message: `--${field.flag} takes no value on the command line, where other processes can see it; give it through ${fileFormOf(field)}`,
    });
  };
  const framework = (spec: FrameworkFlag, inline: string | undefined, shown: string): void => {
    const once = (): boolean => {
      if (!state.given.has(shown)) {
        state.given.add(shown);
        return true;
      }
      state.issues.push({
        path: [],
        kind: "source_conflict",
        message: `${shown} is given more than once; it takes a single value`,
      });
      return false;
    };
    switch (spec.applies) {
      case "switch": {
        const converted: Converted =
          inline === undefined ? { ok: true, value: true } : convert(inline, "boolean");
        if (!converted.ok) {
          state.issues.push({
            path: [],
            kind: "invalid",
            message: `${shown}: ${converted.message}`,
          });
        } else if (once()) {
          state.framework[spec.field] = converted.value === true;
        }
        return;
      }
      case "format": {
        const text = valueOf(inline, shown, []);
        if (text === null) return;
        if (!(FORMATS as readonly string[]).includes(text)) {
          const accepted = FORMATS.map((format) => `'${format}'`).join(", ");
          state.issues.push({
            path: [],
            kind: "invalid",
            message: `${shown} accepts only ${accepted}, got '${text}'`,
          });
        } else {
          once();
        }
        return;
      }
      case "delivery": {
        const text = valueOf(inline, shown, []);
        if (text !== null && once()) state.delivery[spec.name] = text;
        return;
      }
      case "listing": {
        const text = valueOf(inline, shown, []);
        if (text !== null && once()) state.listing[spec.name] = text;
        return;
      }
      case "input": {
        const from = valueOf(inline, shown, []);
        if (from !== null) state.reads.push({ kind: "document", from });
        return;
      }
      case "key": {
        const text = valueOf(inline, shown, []);
        if (text === null) return;
        const key = parseIdempotencyKey(text);
        if (key === null) {
          state.issues.push({ path: [], kind: "invalid", message: `${shown}: ${KEY_RULE}` });
        } else if (once()) {
          state.framework.idempotencyKey = key;
        }
        return;
      }
      case "timeout": {
        const text = valueOf(inline, shown, []);
        if (text === null) return;
        const timeout = parseTimeout(text);
        if (timeout === null) {
          const message = `${shown}: ${TIMEOUT_RULE}, got '${text}'`;
          state.issues.push({ path: [], kind: "invalid", message });
        } else if (once()) {
          state.framework.timeout = timeout;
        }
        return;
      }
      case "profile": {
        const text = valueOf(inline, shown, []);
        if (text !== null && once()) state.framework.profile = text;
        return;
      }
      case "never": {
        if (spec.takesValue) value(inline);
        const because = spec.because === undefined ? "" : `: ${spec.because}`;
        state.issues.push({
          path: [],
          kind: "not_applicable",
          message: `${shown} does not apply to this command${because}`,
        });
        return;
      }
    }
  };
  const closestTo = (name: string): string | undefined => {
    const argument = plan.positionals.find((field) => field.flag === name);
    if (argument !== undefined) return `the ${displayName(argument)}`;
    const [closest] = didYouMean(name, [...plan.flags.keys(), ...frameworkFlagsFor(offers)]);
    if (closest === undefined) return undefined;
    const target = plan.flags.get(closest);
    return `'${target?.kind === "refused" ? fileFormOf(target.field) : `--${closest}`}'`;
  };
  const unknown = (shown: string, meant?: string): void => {
    const suggested = meant === undefined ? "" : `; did you mean ${meant}?`;
    const message = `Unknown flag '${shown}'${suggested}`;
    state.issues.push({ path: [], kind: "unknown_flag", message });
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
      if (target?.kind === "file") file(target.field, inline, fileFlagOf(target.field));
      else if (target?.kind === "refused") refuse(target.field, inline);
      else if (target !== undefined) flag(target.field, target.negated, inline, `--${name}`);
      else if (isReservedName(name)) framework(frameworkFlag(name, offers), inline, `--${name}`);
      else unknown(`--${name}`, closestTo(name));
    } else if (token.startsWith("-") && token.length > 1) {
      const field = token.length === ALIAS_LENGTH ? plan.aliases.get(token.slice(1)) : undefined;
      if (field !== undefined) flag(field, false, undefined, token);
      else unknown(plan.hasSecret ? token.slice(0, ALIAS_LENGTH) : token);
    } else {
      positionals.push(token);
    }
  }
  bindPositionals(state, plan, positionals);
  const { document, issues, named, reads, framework: flags, delivery, listing } = state;
  return {
    document: { ...document },
    issues: [...issues],
    named: new Map(named),
    reads: [...reads],
    framework: { ...flags },
    delivery: { ...delivery },
    listing: { ...listing },
  };
}
