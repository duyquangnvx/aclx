import { z } from "zod";

import type { Shape } from "../binding/binding.ts";
import { flagOf, type KeyFault, keyFault } from "../binding/keys.ts";
import { isReservedFlag } from "../binding/reserved.ts";
import type { JsonSchema } from "../schema/json-schema.ts";
import { convert, dereferenced, type Scalar, wireOf } from "../schema/wire.ts";
import { cliVariable, variableIn } from "../workspace/variable.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** One Setting as it is written down: in JSON, before its schema makes something else of it. */
export const writtenSchema: z.ZodType<string | number | boolean> = z.union([
  z.string(),
  z.number(),
  z.boolean(),
]);

export type Written = z.output<typeof writtenSchema>;

type Setting = {
  readonly key: string;
  readonly schema: z.core.$ZodType;
  readonly scalar: Scalar;
  readonly required: boolean;
  readonly description: string | undefined;
  readonly default: Written | null | undefined;
  readonly property: JsonSchema;
};

/** The Settings of one Run, checked, by the keys the app declared them under. */
export type SettingValues = Readonly<Record<string, unknown>>;

/** The values a Settings shape gives; an empty shape needs a type of its own, since `z.output` of an empty object rejects every other object. */
export type SettingsOf<S extends Shape> =
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- An empty shape gives an object without keys.
  [keyof S] extends [never] ? Readonly<Record<never, never>> : z.output<z.ZodObject<S>>;

const OWNED_KEYS = ["token", "profile", "workspace", "configDir", "cacheDir"] as const;

export type OwnedKey = (typeof OWNED_KEYS)[number];

const OWNED = "would be read from a variable the framework owns";
const NOT_SCALAR = "must be a string, a number or a boolean";

const KEY_FAULTS: Readonly<Record<KeyFault, string>> = {
  "leading-capital": "must not start with a capital",
  unsplittable: "must not have two capitals in a row, '_' or '-'",
};

function refused(key: string, reason: string): TypeError {
  return new TypeError(`defineCli() Setting '${key}' ${reason}`);
}

function checkKey(key: string): void {
  if ((OWNED_KEYS as readonly string[]).includes(key)) throw refused(key, OWNED);
  const fault = keyFault(key);
  if (fault !== null) throw refused(key, KEY_FAULTS[fault]);
  const flag = flagOf(key);
  if (isReservedFlag(flag)) throw refused(key, `has the name of --${flag}, a Reserved name`);
}

/** Throws when a key has no variable of its own, or its schema takes no text. */
export function checkSettings(shape: Shape): void {
  for (const key of Object.keys(shape)) checkKey(key);
  settingsIn(shape);
}

function standingAlone(property: JsonSchema, root: JsonSchema): JsonSchema {
  const schema = dereferenced(property, root);
  if (typeof schema === "boolean") return {};
  const { anyOf, oneOf } = schema;
  return {
    ...schema,
    ...(anyOf === undefined ? {} : { anyOf: anyOf.map((each) => standingAlone(each, root)) }),
    ...(oneOf === undefined ? {} : { oneOf: oneOf.map((each) => standingAlone(each, root)) }),
  };
}

function settingsIn(shape: Shape): readonly Setting[] {
  const schema = z.toJSONSchema(z.object(shape), { io: "input", unrepresentable: "any" });
  const required = new Set(schema.required ?? []);
  return Object.entries(shape).map(([key, own]) => {
    const declared = schema.properties?.[key] ?? {};
    const wire = wireOf(declared, schema);
    if (wire.kind !== "scalar" || typeof declared === "boolean") throw refused(key, NOT_SCALAR);
    const property = standingAlone(declared, schema);
    const { description, default: given } = property;
    return {
      key,
      schema: own,
      scalar: wire.scalar,
      required: required.has(key),
      description,
      default: writtenSchema.nullable().safeParse(given).data,
      property,
    };
  });
}

function variableOf(cliName: string, { key }: Setting): string {
  return cliVariable(cliName, flagOf(key).replaceAll("-", "_").toUpperCase());
}

/** What `--context` tells about one environment variable; its value is never read. */
export type Variable = { readonly description: string | null; readonly required: boolean };

/** The variable that names the Profile of a Run. */
export function profileVariable(cliName: string): string {
  return cliVariable(cliName, "PROFILE");
}

const PROFILE_VARIABLE: Variable = {
  description: "The Profile to use when --profile names none",
  required: false,
};

/** The variable of each Setting and that of the Profile, by name. A Setting is required when it has no default; a Profile may give it too. */
export function variablesOf(shape: Shape, cliName: string): Readonly<Record<string, Variable>> {
  const variables = settingsIn(shape).map((setting): readonly [string, Variable] => [
    variableOf(cliName, setting),
    { description: setting.description ?? null, required: setting.required },
  ]);
  return Object.fromEntries([...variables, [profileVariable(cliName), PROFILE_VARIABLE]]);
}

/** The values a Profile holds, by the keys of the Settings. */
export type StoredSettings = Readonly<Record<string, Written>>;

const WRITTEN: Readonly<Record<Scalar, () => z.ZodType<Written>>> = {
  string: () => z.string(),
  number: () => z.number(),
  boolean: () => z.boolean(),
};

function writtenField({ schema, scalar, property }: Setting): z.ZodType {
  const { default: _default, ...described } = property;
  const { description } = described;
  const field = WRITTEN[scalar]()
    .superRefine((value, context) => {
      for (const { message } of z.safeParse(schema, value).error?.issues ?? []) {
        context.addIssue({ code: "custom", message });
      }
    })
    .meta(described)
    .nullable();
  return (description === undefined ? field : field.describe(description)).optional();
}

/** An input shape with a field for each Setting. It takes what the Setting takes, or `null`, and gives the value as it was written, without the Setting's default or transform. */
export function writtenShape(shape: Shape): Readonly<Record<string, z.ZodType>> {
  return Object.fromEntries(
    settingsIn(shape).map((setting) => [setting.key, writtenField(setting)]),
  );
}

const EXPECTED: Readonly<Record<Scalar, string>> = {
  string: "a string",
  number: "a number",
  boolean: "true or false",
};

/** Where the value of a Setting can come from; the first one that gives it wins. */
export const SETTING_SOURCES = ["variable", "profile", "default"] as const;

type SettingSource = (typeof SETTING_SOURCES)[number];

const MISSING = "Required, but nothing gives it a value";

type Sourced = { readonly value: Written | null; readonly source: SettingSource | null };

/** One Setting as a Run gets it: the value as it is written at its source, null for both when nothing gives one, and what is wrong with it. A default that is given after a transform is not written anywhere, so it is the value that the app gets. `withoutVariable` is what it would be if no variable gave it. */
export type SourcedSetting = Sourced & {
  readonly key: string;
  readonly variable: string;
  readonly problem: string | null;
  readonly withoutVariable: Sourced;
};

type Read =
  | { readonly ok: true; readonly settings: SettingValues }
  | { readonly ok: false; readonly message: string };

export type Resolved = { readonly sourced: readonly SourcedSetting[]; readonly read: Read };

/** What the Settings of a Run come from beside the defaults; `profile` is null when the Run uses none. */
export type SettingSources = {
  readonly cliName: string;
  readonly env: Env;
  readonly profile: { readonly name: string; readonly settings: StoredSettings } | null;
};

type Found = Sourced & {
  readonly setting: Setting;
  readonly variable: string;
  readonly misread: string | null;
  readonly withoutVariable: Sourced;
};

function byDefault({ schema, default: written }: Setting): Sourced {
  if (written !== undefined) return { value: written, source: "default" };
  const { data } = z.safeParse(schema, undefined);
  if (data === undefined) return { value: null, source: null };
  return { value: writtenSchema.safeParse(data).data ?? null, source: "default" };
}

function findWithoutVariable(setting: Setting, profile: SettingSources["profile"]): Sourced {
  const stored = new Map(Object.entries(profile?.settings ?? {})).get(setting.key);
  if (stored !== undefined) return { value: stored, source: "profile" };
  return byDefault(setting);
}

function find(setting: Setting, { cliName, env, profile }: SettingSources): Found {
  const variable = variableOf(cliName, setting);
  const withoutVariable = findWithoutVariable(setting, profile);
  const found = { setting, variable, withoutVariable };
  const text = variableIn(env, variable);
  if (text === undefined) return { ...found, ...withoutVariable, misread: null };
  const converted = convert(text, setting.scalar);
  return converted.ok
    ? { ...found, value: converted.value, source: "variable", misread: null }
    : { ...found, value: text, source: "variable", misread: converted.message };
}

function isGiven({ source }: { readonly source: SettingSource | null }): boolean {
  return source === "variable" || source === "profile";
}

function problemWith(found: Found, issues: readonly z.core.$ZodIssue[]): string | null {
  if (found.misread !== null) return found.misread;
  const own = issues.filter(({ path }) => path[0] === found.setting.key);
  if (own.length === 0) return null;
  return isGiven(found) ? own.map(({ message }) => message).join(", ") : MISSING;
}

function worded(
  { setting, variable, source }: Found,
  problem: string,
  profile: SettingSources["profile"],
): string {
  const expected = `(expected: ${setting.description ?? EXPECTED[setting.scalar]})`;
  const inProfile = profile === null ? "" : `'${setting.key}' in the Profile '${profile.name}'`;
  if (source === "profile") return `${inProfile} is wrong: ${problem} ${expected}`;
  if (source === "variable") return `${variable} is wrong: ${problem} ${expected}`;
  const neither = profile === null ? "" : `, and neither is ${inProfile}`;
  return `${variable} is not set${neither} ${expected}`;
}

function advice(onlyTheProfile: boolean, { cliName, profile }: SettingSources): string {
  const set = `'${cliName} self profile set ${profile?.name ?? "<profile>"}'`;
  return onlyTheProfile
    ? `Ask the user for the right value, and give it to ${set}`
    : `Ask the user to correct the environment, or to give the value to ${set} instead`;
}

/** Decides each Setting: its variable wins over the Profile, and that over the default. The message of a failure names each source a person has to set or correct. */
export function resolveSettings(shape: Shape, sources: SettingSources): Resolved {
  const all = settingsIn(shape).map((setting) => find(setting, sources));
  const document = Object.fromEntries(
    all
      .filter((found) => isGiven(found) && found.misread === null)
      .map(({ setting, value }) => [setting.key, value]),
  );
  const parsed = z.object(shape).safeParse(document);
  const decided = all.map((found) => ({
    found,
    problem: problemWith(found, parsed.error?.issues ?? []),
  }));
  const sourced = decided.map(({ found: { setting, misread: _misread, ...found }, problem }) => ({
    ...found,
    key: setting.key,
    problem,
  }));
  const wrong = decided.flatMap(({ found, problem }) =>
    problem === null ? [] : [{ found, text: worded(found, problem, sources.profile) }],
  );
  if (parsed.success && wrong.length === 0) {
    return { sourced, read: { ok: true, settings: parsed.data } };
  }
  const onlyTheProfile = wrong.every(({ found }) => found.source === "profile");
  const message = `${wrong.map(({ text }) => text).join("; ")}. ${advice(onlyTheProfile, sources)}`;
  return { sourced, read: { ok: false, message } };
}
