import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import type { Shape } from "../binding/binding.ts";
import type { Refusal } from "../envelope/refusal.ts";
import type { Host } from "../host/host.ts";
import { appDirs } from "../workspace/dirs.ts";
import { variableIn } from "../workspace/variable.ts";
import {
  couldNotWrite,
  DIRECTORY_MODE,
  errorCode,
  writeAtomically,
} from "../workspace/workspace.ts";
import {
  profileVariable,
  type Resolved,
  resolveSettings,
  type StoredSettings,
  type Written,
  writtenSchema,
} from "./settings.ts";

type Missing = Extract<Refusal, { readonly code: "NOT_FOUND" }>;

type Unusable = Extract<Refusal, { readonly code: "USER_ACTION_REQUIRED" }>;

/** Why a Profile cannot be used, read or changed. */
export type ProfileProblem = Extract<Refusal, { readonly code: "AMBIGUOUS" }> | Missing | Unusable;

type Failed<P> = { readonly ok: false; readonly problem: P };

export type Attempt<T, P extends ProfileProblem = Unusable> =
  | { readonly ok: true; readonly value: T }
  | Failed<P>;

/** What decided the Profile of a Run: `--profile`, the variable `<BIN>_PROFILE`, or that there is no other. */
export const CHOSEN_BY = ["flag", "variable", "only"] as const;

export type ChosenBy = (typeof CHOSEN_BY)[number];

/** The Profile of a Run, that there is none, or why nothing decides it. */
export type Choice =
  | { readonly kind: "chosen"; readonly name: string; readonly by: ChosenBy }
  | { readonly kind: "none" }
  | { readonly kind: "undecided"; readonly problem: ProfileProblem };

export type Profile = { readonly name: string; readonly settings: StoredSettings };

/**
 * A CLI's Profiles, kept in its configuration directory. A problem with a file is an `Attempt` that failed and names
 * the path. `choose` decides the Profile of a Run whose `--profile` is `named`, by the names alone, so it can choose
 * one whose file is broken; `settingsWith` gives the Settings such a Run gets. `all` is sorted by name. `change`
 * creates the Profile or changes the values given, where null removes one, and never replaces a file it cannot read.
 * `remove` takes such a file away too.
 */
export interface Profiles {
  choose(named: string | undefined): Promise<Choice>;
  settingsWith(choice: Choice): Promise<Attempt<Resolved, Missing | Unusable>>;
  all(): Promise<Attempt<readonly Profile[]>>;
  change(
    name: string,
    values: Readonly<Record<string, Written | null>>,
  ): Promise<Attempt<{ readonly profile: Profile; readonly created: boolean }>>;
  remove(name: string): Promise<Attempt<null, Missing | Unusable>>;
}

type Declared = { readonly name: string; readonly settings: Shape };

type Surroundings = Pick<Host, "env" | "cwd" | "home" | "platform">;

const DIRECTORY = "profiles";
const EXTENSION = ".json";
const NAME = /^[a-z0-9\-]+$/v;

/** The name of a Profile, which is also that of its file. */
export const profileNameSchema: z.ZodString = z
  .string()
  .regex(NAME, "Expected only lower-case letters, digits and '-'");

const fileSchema = z.strictObject({
  settings: z.record(z.string(), writtenSchema),
});

function failed<P extends ProfileProblem>(problem: P): Failed<P> {
  return { ok: false, problem };
}

function needsPerson(message: string): Unusable {
  return { code: "USER_ACTION_REQUIRED", message, details: null };
}

function unreadable(path: string, cause: unknown): Unusable {
  const code = errorCode(cause) ?? "unknown cause";
  return needsPerson(`Could not read ${path} (${code}). Ask the user to make it readable`);
}

function malformed(path: string): Unusable {
  return needsPerson(`${path} does not hold a Profile. Ask the user to correct or remove it`);
}

function parsedFile(text: string): z.output<typeof fileSchema> | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  return fileSchema.safeParse(json).data ?? null;
}

type NamedBy = { readonly name: string; readonly by: ChosenBy; readonly source: string };

/** Opens the Profiles of a CLI without touching the disk. */
export function openProfiles(cli: Declared, host: Surroundings): Profiles {
  const { name: cliName } = cli;
  const { env, cwd, home, platform } = host;
  const directory = join(appDirs({ cliName, env, cwd, home, platform }).config, DIRECTORY);
  const pathOf = (name: string): string => join(directory, `${name}${EXTENSION}`);

  const names = async (): Promise<Attempt<readonly string[]>> => {
    try {
      const files = await readdir(directory);
      const found = files
        .filter((file) => file.endsWith(EXTENSION))
        .map((file) => file.slice(0, -EXTENSION.length))
        .filter((name) => NAME.test(name));
      return { ok: true, value: found.toSorted() };
    } catch (cause) {
      if (errorCode(cause) === "ENOENT") return { ok: true, value: [] };
      return failed(unreadable(directory, cause));
    }
  };

  const notFound = async (name: string, namedBy = ""): Promise<Missing | Unusable> => {
    const existing = await names();
    if (!existing.ok) return existing.problem;
    const others =
      existing.value.length === 0
        ? `There are none yet; '${cliName} self profile set <profile>' creates one`
        : `There are: ${existing.value.join(", ")}`;
    const message = `No Profile is called '${name}'${namedBy}. ${others}`;
    return { code: "NOT_FOUND", message, details: null };
  };

  const read = async (name: string): Promise<Attempt<Profile, Missing | Unusable>> => {
    const path = pathOf(name);
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch (cause) {
      return failed(errorCode(cause) === "ENOENT" ? await notFound(name) : unreadable(path, cause));
    }
    const file = parsedFile(text);
    if (file === null) return failed(malformed(path));
    return { ok: true, value: { name, settings: file.settings } };
  };

  const write = async ({ name, settings }: Profile): Promise<Unusable | null> => {
    const path = pathOf(name);
    const content = new TextEncoder().encode(`${JSON.stringify({ settings }, null, 2)}\n`);
    let cause: unknown;
    try {
      await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE });
      const written = await writeAtomically(join(directory, `.${randomUUID()}.tmp`), path, content);
      if (written.ok) return null;
      ({ cause } = written);
    } catch (thrown) {
      cause = thrown;
    }
    return needsPerson(`${couldNotWrite(path, cause)}. Ask the user to make it writable`);
  };

  const named = (flag: string | undefined): NamedBy | null => {
    if (flag !== undefined) return { name: flag, by: "flag", source: "--profile" };
    const variable = profileVariable(cliName);
    const name = variableIn(env, variable);
    return name === undefined ? null : { name, by: "variable", source: variable };
  };

  return {
    choose: async (flag) => {
      const existing = await names();
      if (!existing.ok) return { kind: "undecided", problem: existing.problem };
      const given = named(flag);
      if (given !== null) {
        const { name, by, source } = given;
        if (existing.value.includes(name)) return { kind: "chosen", name, by };
        return { kind: "undecided", problem: await notFound(name, `, which ${source} names`) };
      }
      const [only, ...others] = existing.value;
      if (only === undefined) return { kind: "none" };
      if (others.length === 0) return { kind: "chosen", name: only, by: "only" };
      const message = `More than one Profile exists: ${existing.value.join(", ")}. Name one with --profile`;
      const details = { candidates: existing.value };
      return { kind: "undecided", problem: { code: "AMBIGUOUS", message, details } };
    },
    settingsWith: async (choice) => {
      const profile = choice.kind === "chosen" ? await read(choice.name) : null;
      if (profile?.ok === false) return profile;
      const sources = { cliName, env, profile: profile === null ? null : profile.value };
      return { ok: true, value: resolveSettings(cli.settings, sources) };
    },
    all: async () => {
      const existing = await names();
      if (!existing.ok) return existing;
      const profiles: Profile[] = [];
      for (const name of existing.value) {
        const profile = await read(name);
        if (profile.ok) profiles.push(profile.value);
        else if (profile.problem.code === "USER_ACTION_REQUIRED") return failed(profile.problem);
      }
      return { ok: true, value: profiles };
    },
    change: async (name, values) => {
      const before = await read(name);
      if (!before.ok && before.problem.code === "USER_ACTION_REQUIRED") {
        return failed(before.problem);
      }
      const kept = before.ok ? before.value.settings : {};
      const settings = Object.fromEntries(
        Object.entries({ ...kept, ...values }).flatMap(([key, value]) =>
          value === null ? [] : [[key, value]],
        ),
      );
      const profile = { name, settings };
      const problem = await write(profile);
      return problem === null
        ? { ok: true, value: { profile, created: !before.ok } }
        : failed(problem);
    },
    remove: async (name) => {
      const path = pathOf(name);
      try {
        await unlink(path);
        return { ok: true, value: null };
      } catch (cause) {
        if (errorCode(cause) === "ENOENT") return failed(await notFound(name));
        const code = errorCode(cause) ?? "unknown cause";
        return failed(needsPerson(`Could not remove ${path} (${code}). Ask the user to remove it`));
      }
    },
  };
}
