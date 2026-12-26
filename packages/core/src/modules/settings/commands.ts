import { z } from "zod";

import type { Shape } from "../binding/binding.ts";
import { defineCommand, type LoadedCommand } from "../definition/define.ts";
import { fail, type Failed } from "../envelope/fail.ts";
import { collection, page } from "../schema/collection.ts";
import { CHOSEN_BY, type Choice, profileNameSchema, type Profiles } from "./profiles.ts";
import { SETTING_SOURCES, type Written, writtenSchema, writtenShape } from "./settings.ts";

export type ProfileCommandName = "set" | "list" | "show" | "bind" | "unbind" | "delete";

/** What the `self profile` commands act on: the Settings a CLI declares, and its Profiles. */
export type ProfileScope = { readonly settings: Shape; readonly profiles: Profiles };

const storedSettings = z.record(z.string(), writtenSchema);
const changes: z.ZodType<Readonly<Record<string, Written | null>>> = z.record(
  z.string(),
  writtenSchema.nullable(),
);

const profileArgument = profileNameSchema.describe("The name of the Profile");

function setCommand({ settings, profiles }: ProfileScope): LoadedCommand {
  return {
    ...defineCommand({
      description: "Create a Profile, or change the values given",
      input: { ...writtenShape(settings), profile: profileArgument },
      output: z.object({
        profile: z.string(),
        created: z.boolean(),
        settings: storedSettings,
      }),
      execution: { effect: "write", idempotency: "natural" },
      cli: { positional: ["profile"] },
      errors: ["USER_ACTION_REQUIRED"],
      run: async ({ input: { profile: name, ...values } }) => {
        const changed = await profiles.change(name, changes.parse(values));
        if (!changed.ok) return fail(changed.problem.code, { message: changed.problem.message });
        const { profile, created } = changed.value;
        return { profile: profile.name, created, settings: { ...profile.settings } };
      },
    }),
    profile: "argument",
  };
}

const Row = z.object({ profile: z.string(), settings: storedSettings });

function listCommand({ profiles }: ProfileScope): LoadedCommand {
  return defineCommand({
    description: "List the Profiles and the values they hold",
    output: collection(Row),
    execution: { effect: "read" },
    errors: ["USER_ACTION_REQUIRED"],
    run: async () => {
      const all = await profiles.all();
      if (!all.ok) return fail(all.problem.code, { message: all.problem.message });
      return page(all.value.map(({ name, settings }) => ({ profile: name, settings })));
    },
  });
}

const shown = z.object({
  profile: z.string().nullable(),
  chosenBy: z.enum(CHOSEN_BY).nullable(),
  problem: z.object({ code: z.enum(["AMBIGUOUS", "NOT_FOUND"]), message: z.string() }).nullable(),
  settings: z.record(
    z.string(),
    z.object({
      value: writtenSchema.nullable(),
      source: z.enum(SETTING_SOURCES).nullable(),
      variable: z.string(),
      problem: z.string().nullable(),
    }),
  ),
});

const NO_PROFILE: Choice = { kind: "none" };

type Shown = z.output<typeof shown>;

function problemOf(choice: Choice): Shown["problem"] {
  if (choice.kind !== "undecided") return null;
  const { code, message } = choice.problem;
  return code === "USER_ACTION_REQUIRED" ? null : { code, message };
}

function showCommand({ profiles }: ProfileScope): LoadedCommand {
  return {
    description: "Show the Profile a command would use and why, and where each value comes from",
    output: shown,
    execution: { effect: "read" },
    errors: ["NOT_FOUND", "USER_ACTION_REQUIRED"],
    run: async ({ profile: choice = NO_PROFILE }): Promise<Shown | Failed> => {
      if (choice.kind === "undecided" && choice.problem.code === "USER_ACTION_REQUIRED") {
        return fail(choice.problem.code, { message: choice.problem.message });
      }
      const resolved = await profiles.settingsWith(choice);
      if (!resolved.ok) return fail(resolved.problem.code, { message: resolved.problem.message });
      const { sourced } = resolved.value;
      return {
        profile: choice.kind === "chosen" ? choice.name : null,
        chosenBy: choice.kind === "chosen" ? choice.by : null,
        problem: problemOf(choice),
        settings: Object.fromEntries(
          sourced.map(({ key, value, source, variable, problem }) => [
            key,
            { value, source, variable, problem },
          ]),
        ),
      };
    },
  };
}

function bindCommand({ profiles }: ProfileScope): LoadedCommand {
  return {
    ...defineCommand({
      description: "Use a Profile for every command in this project that names none",
      input: { profile: profileArgument },
      output: z.object({ profile: z.string(), project: z.string() }),
      execution: { effect: "write", idempotency: "natural" },
      cli: { positional: ["profile"] },
      errors: ["NOT_FOUND", "USER_ACTION_REQUIRED"],
      run: async ({ input: { profile } }) => {
        const bound = await profiles.bind(profile);
        if (!bound.ok) return fail(bound.problem.code, { message: bound.problem.message });
        return { profile, project: bound.value.root };
      },
    }),
    profile: "argument",
  };
}

function unbindCommand({ profiles }: ProfileScope): LoadedCommand {
  return defineCommand({
    description: "Remove what 'bind' set for this project",
    output: z.object({ project: z.string(), removed: z.boolean() }),
    execution: { effect: "write", idempotency: "natural" },
    errors: ["USER_ACTION_REQUIRED"],
    run: async () => {
      const unbound = await profiles.unbind();
      if (!unbound.ok) return fail(unbound.problem.code, { message: unbound.problem.message });
      return { project: unbound.value.root, removed: unbound.value.removed };
    },
  });
}

function deleteCommand({ profiles }: ProfileScope): LoadedCommand {
  return {
    ...defineCommand({
      description: "Remove a Profile, the values it holds, and its use by every project",
      input: { profile: profileArgument },
      output: z.object({ profile: z.string(), projectProfilesRemoved: z.number() }),
      execution: { effect: "destructive", idempotency: "natural" },
      cli: { positional: ["profile"] },
      errors: ["NOT_FOUND", "USER_ACTION_REQUIRED"],
      run: async ({ input: { profile } }) => {
        const removed = await profiles.remove(profile);
        if (!removed.ok) return fail(removed.problem.code, { message: removed.problem.message });
        return { profile, projectProfilesRemoved: removed.value.released };
      },
    }),
    profile: "argument",
  };
}

/** One of the framework's `self profile` commands, bound to the Profiles it serves. */
export function profileCommand(name: ProfileCommandName, scope: ProfileScope): LoadedCommand {
  switch (name) {
    case "set":
      return setCommand(scope);
    case "list":
      return listCommand(scope);
    case "show":
      return showCommand(scope);
    case "bind":
      return bindCommand(scope);
    case "unbind":
      return unbindCommand(scope);
    case "delete":
      return deleteCommand(scope);
  }
}
