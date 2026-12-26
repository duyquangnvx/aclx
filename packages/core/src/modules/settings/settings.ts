import { z } from "zod";

import type { Shape } from "../binding/binding.ts";
import { flagOf, type KeyFault, keyFault } from "../binding/keys.ts";
import { isReservedFlag } from "../binding/reserved.ts";
import { convert, type Scalar, wireOf } from "../schema/wire.ts";
import { cliVariable, variableIn } from "../workspace/variable.ts";

type Env = Readonly<Record<string, string | undefined>>;

type Setting = {
  readonly key: string;
  readonly scalar: Scalar;
  readonly required: boolean;
  readonly description: string | undefined;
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

function settingsIn(shape: Shape): readonly Setting[] {
  const schema = z.toJSONSchema(z.object(shape), { io: "input", unrepresentable: "any" });
  const required = new Set(schema.required ?? []);
  return Object.keys(shape).map((key) => {
    const property = schema.properties?.[key] ?? {};
    const wire = wireOf(property);
    if (wire.kind !== "scalar") throw refused(key, NOT_SCALAR);
    const description = typeof property === "object" ? property.description : undefined;
    return { key, scalar: wire.scalar, required: required.has(key), description };
  });
}

function variableOf(cliName: string, { key }: Setting): string {
  return cliVariable(cliName, flagOf(key).replaceAll("-", "_").toUpperCase());
}

/** What `--context` tells about one environment variable; its value is never read. */
export type Variable = { readonly description: string | null; readonly required: boolean };

/** The variable of each Setting, by name. */
export function variablesOf(shape: Shape, cliName: string): Readonly<Record<string, Variable>> {
  return Object.fromEntries(
    settingsIn(shape).map((setting) => [
      variableOf(cliName, setting),
      { description: setting.description ?? null, required: setting.required },
    ]),
  );
}

const EXPECTED: Readonly<Record<Scalar, string>> = {
  string: "a string",
  number: "a number",
  boolean: "true or false",
};

type Problem = { readonly setting: Setting; readonly wrong: string | null };

function worded({ setting, wrong }: Problem, cliName: string): string {
  const state = wrong === null ? "is not set" : `is wrong: ${wrong}`;
  const expected = setting.description ?? EXPECTED[setting.scalar];
  return `${variableOf(cliName, setting)} ${state} (expected: ${expected})`;
}

export type Read =
  | { readonly ok: true; readonly settings: SettingValues }
  | { readonly ok: false; readonly message: string };

/** Reads every Setting from its variable, or takes its default. The message of a failure names each variable a person has to set or correct. */
export function readSettings(shape: Shape, cliName: string, env: Env): Read {
  const settings = settingsIn(shape);
  const texts = settings.flatMap((setting) => {
    const text = variableIn(env, variableOf(cliName, setting));
    return text === undefined ? [] : [{ setting, converted: convert(text, setting.scalar) }];
  });
  const document = Object.fromEntries(
    texts.flatMap(({ setting, converted }) =>
      converted.ok ? [[setting.key, converted.value]] : [],
    ),
  );
  const parsed = z.object(shape).safeParse(document);
  const problems = settings.flatMap((setting): Problem[] => {
    const read = texts.find((text) => text.setting === setting);
    if (read?.converted.ok === false) return [{ setting, wrong: read.converted.message }];
    const issues = (parsed.error?.issues ?? []).filter(({ path }) => path[0] === setting.key);
    if (issues.length === 0) return [];
    const wrong = read === undefined ? null : issues.map(({ message }) => message).join(", ");
    return [{ setting, wrong }];
  });
  if (parsed.success && problems.length === 0) return { ok: true, settings: parsed.data };
  const message = problems.map((problem) => worded(problem, cliName)).join("; ");
  return { ok: false, message: `${message}. Ask the user to correct the environment` };
}
