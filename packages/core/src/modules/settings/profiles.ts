import { join } from "node:path";

import { z } from "zod";

import type { Shape } from "../binding/binding.ts";
import { type Attempt, failed, needsPerson, type Unusable } from "../envelope/attempt.ts";
import type { Refusal } from "../envelope/refusal.ts";
import type { Host } from "../host/host.ts";
import { appDirs } from "../workspace/dirs.ts";
import { variableIn } from "../workspace/variable.ts";
import { type Naming, openProjects, type ProjectProfile, type Unbound } from "./projects.ts";
import {
  profileVariable,
  type Resolved,
  resolveSettings,
  type StoredSettings,
  type Written,
  writtenSchema,
} from "./settings.ts";
import { openStore } from "./store.ts";

export type Missing = Extract<Refusal, { readonly code: "NOT_FOUND" }>;

type ProfileProblem = Extract<Refusal, { readonly code: "AMBIGUOUS" }> | Missing | Unusable;

/** What decided the Profile of a Run: `--profile`, the variable `<BIN>_PROFILE`, the Project Profile, or that there is no other. */
export const CHOSEN_BY = ["flag", "variable", "project", "only"] as const;

type ChosenBy = (typeof CHOSEN_BY)[number];

/** The Profile of a Run, that there is none, one that was named although a token in the environment signs the Run in, or why nothing decides it. */
export type Choice =
  | { readonly kind: "chosen"; readonly name: string; readonly by: ChosenBy }
  | {
      readonly kind: "barred";
      readonly name: string;
      readonly by: ChosenBy;
      readonly problem: Unusable;
    }
  | { readonly kind: "none" }
  | { readonly kind: "undecided"; readonly problem: ProfileProblem };

/** The name of the Profile that a Run uses, or null when it uses none. */
export function chosenProfile(choice: Choice): string | null {
  return choice.kind === "chosen" ? choice.name : null;
}

type Profile = { readonly name: string; readonly settings: StoredSettings };

/**
 * A CLI's Profiles, kept in its configuration directory. A problem with a file is an `Attempt` that failed and names
 * the path. `choose` decides the Profile of a Run whose `--profile` is `named`, by the names alone, so it can choose
 * one whose file is broken. `token` names the variable whose token signs the Run in; such a Run uses no Profile.
 * `settingsWith` gives the Settings that a Run with this choice gets. `all` is sorted by name. `change`
 * creates the Profile or changes the values given, where null removes one, and never replaces a file it cannot read.
 * `remove` takes such a file away too, after `signOut`, and tells how many Project Profiles name the Profile. They
 * stay, and `choose` gives a problem in those projects and no other Profile. `bind` and `unbind` set and remove the Project Profile of the project that the working directory is in.
 */
export interface Profiles {
  choose(named: string | undefined, token: string | null): Promise<Choice>;
  settingsWith(choice: Choice): Promise<Attempt<Resolved, Missing | Unusable>>;
  all(): Promise<Attempt<readonly Profile[]>>;
  change(
    name: string,
    values: Readonly<Record<string, Written | null>>,
  ): Promise<Attempt<{ readonly profile: Profile; readonly created: boolean }>>;
  remove<P>(
    name: string,
    signOut: () => Promise<Attempt<unknown, P>>,
  ): Promise<Attempt<Naming, Missing | Unusable | P>>;
  bind(name: string): Promise<Attempt<ProjectProfile, Missing | Unusable>>;
  unbind(): Promise<Attempt<Unbound>>;
}

type Declared = { readonly name: string; readonly settings: Shape };

type Surroundings = Pick<Host, "env" | "cwd" | "home" | "platform">;

const DIRECTORY = "profiles";
const NAME = /^[a-z0-9\-]+$/v;

/** The name of a Profile, which is also that of its file. */
export const profileNameSchema: z.ZodString = z
  .string()
  .regex(NAME, "Expected only lower-case letters, digits and '-'");

const fileSchema = z.strictObject({
  settings: z.record(z.string(), writtenSchema),
});

type NamedBy = {
  readonly name: string;
  readonly by: ChosenBy;
  readonly wording: string;
  readonly advice?: string;
};

function tokenAndProfile(token: string, { name, wording }: NamedBy): Unusable {
  return needsPerson(
    `${token} is set beside the Profile '${name}'${wording}, and a call signs in with only one of them. Ask the user to unset ${token} to use the Profile, or name no Profile to use the token`,
  );
}

/** Opens the Profiles of a CLI without touching the disk. */
export function openProfiles(cli: Declared, host: Surroundings): Profiles {
  const { name: cliName } = cli;
  const { env, cwd, home, platform } = host;
  const directory = join(appDirs({ cliName, env, cwd, home, platform }).config, DIRECTORY);
  const files = openStore(directory, "a Profile", fileSchema);
  const projects = openProjects(cliName, host);

  const names = async (): Promise<Attempt<readonly string[]>> => {
    const stored = await files.names();
    if (!stored.ok) return stored;
    return { ok: true, value: stored.value.filter((name) => NAME.test(name)) };
  };

  const notFound = async ({
    name,
    wording = "",
    advice,
  }: Pick<NamedBy, "name"> & Partial<NamedBy>): Promise<Missing | Unusable> => {
    const existing = await names();
    if (!existing.ok) return existing.problem;
    const others =
      existing.value.length === 0
        ? `There are none yet; '${cliName} self profile set <profile>' creates one`
        : `There are: ${existing.value.join(", ")}`;
    const message = [`No Profile is called '${name}'${wording}`, others, advice]
      .filter((part) => part !== undefined)
      .join(". ");
    return { code: "NOT_FOUND", message, details: null };
  };

  const missing = async (name: string): Promise<Missing | Unusable | null> => {
    const existing = await names();
    if (!existing.ok) return existing.problem;
    return existing.value.includes(name) ? null : notFound({ name });
  };

  const read = async (name: string): Promise<Attempt<Profile, Missing | Unusable>> => {
    const file = await files.read(name);
    if (!file.ok) return file;
    if (file.value === null) return failed(await notFound({ name }));
    return { ok: true, value: { name, settings: file.value.settings } };
  };

  const namedInCall = (flag: string | undefined): NamedBy | null => {
    if (flag !== undefined) return { name: flag, by: "flag", wording: ", which --profile names" };
    const variable = profileVariable(cliName);
    const name = variableIn(env, variable);
    return name === undefined
      ? null
      : { name, by: "variable", wording: `, which ${variable} names` };
  };

  const namedByProject = async (): Promise<Attempt<NamedBy | null>> => {
    const bound = await projects.current();
    if (!bound.ok) return bound;
    if (bound.value === null) return { ok: true, value: null };
    const { root, profile } = bound.value;
    const wording = `, the Project Profile of ${root}`;
    const advice = `Ask the user which Profile this project should use: '${cliName} self profile bind <profile>' sets it, and '${cliName} self profile unbind' removes the choice`;
    return { ok: true, value: { name: profile, by: "project", wording, advice } };
  };

  return {
    choose: async (flag, token) => {
      const inCall = namedInCall(flag);
      if (inCall === null && token !== null) return { kind: "none" };
      const existing = await names();
      if (!existing.ok) return { kind: "undecided", problem: existing.problem };
      const given =
        inCall === null ? await namedByProject() : ({ ok: true, value: inCall } as const);
      if (!given.ok) return { kind: "undecided", problem: given.problem };
      if (given.value !== null) {
        const { name, by } = given.value;
        if (!existing.value.includes(name)) {
          return { kind: "undecided", problem: await notFound(given.value) };
        }
        if (token === null) return { kind: "chosen", name, by };
        return { kind: "barred", name, by, problem: tokenAndProfile(token, given.value) };
      }
      const [only, ...others] = existing.value;
      if (only === undefined) return { kind: "none" };
      if (others.length === 0) return { kind: "chosen", name: only, by: "only" };
      const message = `More than one Profile exists: ${existing.value.join(", ")}. Name one with --profile`;
      const details = { candidates: existing.value };
      return { kind: "undecided", problem: { code: "AMBIGUOUS", message, details } };
    },
    settingsWith: async (choice) => {
      const profile = "name" in choice ? await read(choice.name) : null;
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
      const written = await files.write(name, { settings });
      return written.ok ? { ok: true, value: { profile, created: !before.ok } } : written;
    },
    remove: async (name, signOut) => {
      const problem = await missing(name);
      if (problem !== null) return failed(problem);
      const signedOut = await signOut();
      if (!signedOut.ok) return signedOut;
      const removed = await files.remove(name);
      return removed.ok ? { ok: true, value: await projects.naming(name) } : removed;
    },
    bind: async (name) => {
      const problem = await missing(name);
      return problem === null ? projects.bind(name) : failed(problem);
    },
    unbind: async () => projects.unbind(),
  };
}
