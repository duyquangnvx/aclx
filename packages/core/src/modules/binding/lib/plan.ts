import { z } from "zod";

import { claimsStdin, wireShapeOf } from "../../schema/resolve.ts";
import { isReservedFlag, RESERVED_ALIAS } from "../reserved.ts";
import { type Wire, wireOf } from "./wire.ts";

export type Shape = Readonly<Record<string, z.core.$ZodType>>;

export type BindingOptions = {
  readonly positional?: readonly string[];
  readonly alias?: Readonly<Partial<Record<string, string>>>;
  readonly file?: readonly string[];
  readonly secret?: readonly string[];
};

export type Field = {
  readonly key: string;
  readonly flag: string;
  readonly wire: Wire;
  readonly required: boolean;
  readonly positional: boolean;
  readonly secret: boolean;
  readonly claimsStdin: boolean;
};

type FlagTarget =
  | { readonly kind: "value"; readonly field: Field; readonly negated: boolean }
  | { readonly kind: "file"; readonly field: Field }
  | { readonly kind: "refused"; readonly field: Field };

export type BindingPlan = {
  readonly fields: readonly Field[];
  readonly flags: ReadonlyMap<string, FlagTarget>;
  readonly aliases: ReadonlyMap<string, Field>;
  readonly positionals: readonly Field[];
  readonly hasSecret: boolean;
};

const ALIAS = /^[A-Za-z]$/v;

const CAPITAL = /\p{Lu}/gv;
const DOUBLE_CAPITAL = /\p{Lu}{2}/v;
const LEADING_CAPITAL = /^\p{Lu}/v;

function flagOf(key: string): string {
  return key.replaceAll(CAPITAL, (capital) => `-${capital.toLowerCase()}`);
}

const FILE_SUFFIX = "-file";

export function fileFlagOf(field: Field): string {
  return `--${field.flag}${FILE_SUFFIX}`;
}

/** What a message calls a field: the form its value is given in. */
export function displayName(field: Field): string {
  if (field.secret) return fileFlagOf(field);
  return field.positional ? `argument <${field.flag}>` : `--${field.flag}`;
}

function checkKey(key: string): void {
  if (LEADING_CAPITAL.test(key)) {
    throw new Error(
      `defineCommand: input key '${key}' must not start with a capital, since each capital binds to '-' plus its lower case`,
    );
  }
  if (DOUBLE_CAPITAL.test(key) || key.includes("_") || key.includes("-")) {
    throw new Error(
      `defineCommand: input key '${key}' must not have two capitals in a row, '_' or '-', since each capital binds to '-' plus its lower case`,
    );
  }
}

/** The JSON Schema of the Input document as Binding parses it; a part JSON Schema cannot represent takes any value. */
export function wireSchemaOf(input: Shape): z.core.JSONSchema.BaseSchema {
  return z.toJSONSchema(z.object(wireShapeOf(input)), { io: "input", unrepresentable: "any" });
}

type Listed = { readonly positional: readonly string[]; readonly secret: readonly string[] };

function fieldsOf(input: Shape, { positional, secret }: Listed): Field[] {
  const schema = wireSchemaOf(input);
  const required = new Set(schema.required ?? []);
  return Object.entries(input).map(([key, field]) => ({
    key,
    flag: flagOf(key),
    wire: wireOf(schema.properties?.[key] ?? {}),
    required: required.has(key),
    positional: positional.includes(key),
    secret: secret.includes(key),
    claimsStdin: claimsStdin(field),
  }));
}

function checkPositionals(input: Shape, positional: readonly string[], fields: Field[]): Field[] {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  return positional.map((key, index) => {
    const field = byKey.get(key);
    const at = `defineCommand: positional '${key}'`;
    if (field === undefined || !Object.hasOwn(input, key))
      throw new Error(`${at} is not an input key`);
    if (positional.indexOf(key) !== index) throw new Error(`${at} is listed twice`);
    const last = index === positional.length - 1;
    if (field.wire.kind === "json" || (field.wire.kind === "array" && !last)) {
      throw new Error(`${at} must be a scalar field, or an array of scalars in the last place`);
    }
    if (
      field.required &&
      positional.slice(0, index).some((before) => !byKey.get(before)?.required)
    ) {
      throw new Error(`${at} is required and must come before every optional positional`);
    }
    return field;
  });
}

function takesText({ wire }: Field): boolean {
  return wire.kind === "scalar" && wire.scalar === "string";
}

function fileFieldsOf(fields: readonly Field[], file: readonly string[]): Field[] {
  return file.map((key, index) => {
    const field = fields.find((each) => each.key === key);
    const at = `defineCommand: cli.file '${key}'`;
    if (field === undefined) throw new Error(`${at} is not an input key`);
    if (file.indexOf(key) !== index) throw new Error(`${at} is listed twice`);
    if (field.positional) throw new Error(`${at} names a positional, which has no flag`);
    if (!takesText(field)) throw new Error(`${at} must name a string field`);
    return field;
  });
}

function secretFieldsOf(
  fields: readonly Field[],
  secret: readonly string[],
  file: readonly string[],
): Field[] {
  return secret.map((key, index) => {
    const field = fields.find((each) => each.key === key);
    const at = `defineCommand: cli.secret '${key}'`;
    if (field === undefined) throw new Error(`${at} is not an input key`);
    if (secret.indexOf(key) !== index) throw new Error(`${at} is listed twice`);
    if (field.positional) {
      throw new Error(`${at} names a positional, whose value is on the command line`);
    }
    if (file.includes(key)) {
      throw new Error(`${at} is also in cli.file; list it only in cli.secret`);
    }
    if (!takesText(field) || field.claimsStdin) {
      throw new Error(`${at} must name a string field`);
    }
    return field;
  });
}

function checkReserved(fields: readonly Field[], fileFields: readonly Field[]): void {
  for (const { key, flag, positional } of fields) {
    if (!positional && isReservedFlag(flag)) {
      throw new Error(`defineCommand: input key '${key}' binds to --${flag}, a Reserved name`);
    }
  }
  for (const { key, flag, secret } of fileFields) {
    const fileFlag = `${flag}${FILE_SUFFIX}`;
    if (isReservedFlag(fileFlag)) {
      const list = secret ? "cli.secret" : "cli.file";
      throw new Error(`defineCommand: ${list} '${key}' binds to --${fileFlag}, a Reserved name`);
    }
  }
}

function flagsOf(fields: readonly Field[], fileFields: readonly Field[]): Map<string, FlagTarget> {
  const flags = new Map<string, FlagTarget>();
  const add = (flag: string, target: FlagTarget): void => {
    const taken = flags.get(flag);
    if (taken !== undefined) {
      throw new Error(
        `defineCommand: input keys '${taken.field.key}' and '${target.field.key}' both bind to --${flag}`,
      );
    }
    flags.set(flag, target);
  };
  for (const field of fields.filter((each) => !each.positional)) {
    if (field.secret) {
      add(field.flag, { kind: "refused", field });
      continue;
    }
    add(field.flag, { kind: "value", field, negated: false });
    if (field.wire.kind === "scalar" && field.wire.scalar === "boolean") {
      add(`no-${field.flag}`, { kind: "value", field, negated: true });
    }
  }
  for (const field of fileFields) add(`${field.flag}${FILE_SUFFIX}`, { kind: "file", field });
  return flags;
}

function aliasesOf(fields: readonly Field[], alias: BindingOptions["alias"]): Map<string, Field> {
  const aliases = new Map<string, Field>();
  for (const [key, letter] of Object.entries(alias ?? {})) {
    if (letter === undefined) continue;
    const field = fields.find((each) => each.key === key);
    const at = `defineCommand: alias '${letter}' of '${key}'`;
    if (field === undefined) throw new Error(`${at} names no input key`);
    if (field.positional) throw new Error(`${at} names a positional, which has no flag`);
    if (field.secret) {
      throw new Error(
        `${at} names a field of cli.secret, which takes no value on the command line`,
      );
    }
    if (!ALIAS.test(letter)) throw new Error(`${at} must be one letter`);
    if (letter === RESERVED_ALIAS) throw new Error(`${at} is reserved for -${RESERVED_ALIAS}`);
    const taken = aliases.get(letter);
    if (taken !== undefined) throw new Error(`${at} is also the alias of '${taken.key}'`);
    aliases.set(letter, field);
  }
  return aliases;
}

/** Derives a command's argv surface from its input shape, throwing on any Binding mistake. */
export function planBinding(input: Shape, options: BindingOptions = {}): BindingPlan {
  for (const key of Object.keys(input)) checkKey(key);
  const { positional = [], file = [], secret = [] } = options;
  const fields = fieldsOf(input, { positional, secret });
  const positionals = checkPositionals(input, positional, fields);
  const fileFields = [...fileFieldsOf(fields, file), ...secretFieldsOf(fields, secret, file)];
  checkReserved(fields, fileFields);
  return {
    fields,
    positionals,
    flags: flagsOf(fields, fileFields),
    aliases: aliasesOf(fields, options.alias),
    hasSecret: secret.length > 0,
  };
}
