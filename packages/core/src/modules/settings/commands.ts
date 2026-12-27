import { z } from "zod";

import type { SignIns, TurnProblem } from "../auth/sign-ins.ts";
import type { Shape } from "../binding/binding.ts";
import { SIGN_IN_SOURCES } from "../definition/auth.ts";
import { defineCommand } from "../definition/define.ts";
import { type FrameworkCommand, plainCommand } from "../definition/framework-command.ts";
import type { Attempt, Unusable } from "../envelope/attempt.ts";
import { fail, type Failed } from "../envelope/fail.ts";
import type { Warning } from "../envelope/envelope.ts";
import { collection, page } from "../schema/collection.ts";
import { CHOSEN_BY, type Choice, profileNameSchema, type Profiles } from "./profiles.ts";
import {
  SETTING_SOURCES,
  type SourcedSetting,
  type Written,
  writtenSchema,
  writtenShape,
} from "./settings.ts";

export type ProfileCommandName = "set" | "list" | "show" | "bind" | "unbind" | "delete";

/** What the `self profile` commands act on: the Settings a CLI declares, its Profiles, and for a CLI with `auth` their Sign-ins and the key of the Setting that names the server. */
export type ProfileScope = {
  readonly settings: Shape;
  readonly profiles: Profiles;
  readonly auth: { readonly signIns: SignIns; readonly server: string } | null;
};

const storedSettings = z.record(z.string(), writtenSchema);
const changes: z.ZodType<Readonly<Record<string, Written | null>>> = z.record(
  z.string(),
  writtenSchema.nullable(),
);

const profileArgument = profileNameSchema.describe("The name of the Profile");

function setCommand({ settings, profiles }: ProfileScope): FrameworkCommand {
  return plainCommand(
    defineCommand({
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
    "argument",
  );
}

const accountSchema = z.object({ id: z.string(), name: z.string() });

const storedSignIn = z.object({ server: writtenSchema, account: accountSchema.nullable() });

const listed = z.object({
  profile: z.string(),
  settings: storedSettings,
  signIn: storedSignIn.nullable().optional(),
});

type Listed = z.output<typeof listed>;

function listCommand({ profiles, auth }: ProfileScope): FrameworkCommand {
  return plainCommand(
    defineCommand({
      description:
        auth === null
          ? "List the Profiles and the values they hold"
          : "List the Profiles, the values they hold and whose account each is signed in to",
      output: collection(auth === null ? listed.omit({ signIn: true }) : listed),
      execution: { effect: "read" },
      errors: ["USER_ACTION_REQUIRED"],
      run: async () => {
        const all = await profiles.all();
        if (!all.ok) return fail(all.problem.code, { message: all.problem.message });
        const rows: Listed[] = [];
        for (const { name, settings } of all.value) {
          const facts = auth === null ? null : await auth.signIns.facts(name);
          if (facts?.ok === false) {
            return fail(facts.problem.code, { message: facts.problem.message });
          }
          const row = { profile: name, settings };
          rows.push(facts === null ? row : { ...row, signIn: facts.value });
        }
        return page(rows);
      },
    }),
    "unused",
  );
}

const PROBLEM_CODES = ["AMBIGUOUS", "NOT_FOUND", "USER_ACTION_REQUIRED"] as const;

const shownSignIn = z.object({
  source: z.enum(SIGN_IN_SOURCES).nullable(),
  variable: z.string(),
  server: writtenSchema.nullable(),
  account: accountSchema.nullable(),
  problem: z.string().nullable(),
});

const shown = z.object({
  profile: z.string().nullable(),
  chosenBy: z.enum(CHOSEN_BY).nullable(),
  problem: z.object({ code: z.enum(PROBLEM_CODES), message: z.string() }).nullable(),
  settings: z.record(
    z.string(),
    z.object({
      value: writtenSchema.nullable(),
      source: z.enum(SETTING_SOURCES).nullable(),
      variable: z.string(),
      problem: z.string().nullable(),
    }),
  ),
  signIn: shownSignIn.nullable().optional(),
});

type Shown = z.output<typeof shown>;

function problemOf(choice: Choice): Shown["problem"] {
  if (!("problem" in choice)) return null;
  const { code, message } = choice.problem;
  return { code, message };
}

async function signInOf(
  { signIns, server }: NonNullable<ProfileScope["auth"]>,
  choice: Choice,
  sourced: readonly SourcedSetting[],
): Promise<Shown["signIn"]> {
  if (choice.kind === "undecided") return null;
  const name = "name" in choice ? choice.name : null;
  const { source, facts, access } = await signIns.standing(name, sourced, server);
  return {
    source,
    variable: signIns.variable,
    server: facts?.server ?? null,
    account: facts?.account ?? null,
    problem: access.kind === "refused" ? access.refusal.message : null,
  };
}

function showCommand({ profiles, auth }: ProfileScope): FrameworkCommand {
  return {
    description: "Show the Profile a command would use and why, and where each value comes from",
    output: auth === null ? shown.omit({ signIn: true }) : shown,
    execution: { effect: "read" },
    errors: ["NOT_FOUND", "USER_ACTION_REQUIRED"],
    profile: "shown",
    refusal: null,
    run: async ({ profile: choice }): Promise<Shown | Failed> => {
      if (choice.kind === "undecided" && choice.problem.code === "USER_ACTION_REQUIRED") {
        return fail(choice.problem.code, { message: choice.problem.message });
      }
      const resolved = await profiles.settingsWith(choice);
      if (!resolved.ok) return fail(resolved.problem.code, { message: resolved.problem.message });
      const { sourced } = resolved.value;
      return {
        profile: "name" in choice ? choice.name : null,
        chosenBy: "name" in choice ? choice.by : null,
        problem: problemOf(choice),
        settings: Object.fromEntries(
          sourced.map(({ key, value, source, variable, problem }) => [
            key,
            { value, source, variable, problem },
          ]),
        ),
        ...(auth === null ? {} : { signIn: await signInOf(auth, choice, sourced) }),
      };
    },
  };
}

function bindCommand({ profiles }: ProfileScope): FrameworkCommand {
  return plainCommand(
    defineCommand({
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
    "argument",
  );
}

function unbindCommand({ profiles }: ProfileScope): FrameworkCommand {
  return plainCommand(
    defineCommand({
      description: "Remove what 'bind' set for this project",
      output: z.object({ project: z.string(), removed: z.boolean() }),
      execution: { effect: "write", idempotency: "natural" },
      errors: ["USER_ACTION_REQUIRED"],
      run: async () => {
        const unbound = await profiles.unbind();
        if (!unbound.ok) return fail(unbound.problem.code, { message: unbound.problem.message });
        return { project: unbound.value.root, removed: unbound.value.removed };
      },
    }),
    "unused",
  );
}

const deleteInput = { profile: profileArgument };

const deleted = z.object({ profile: z.string(), projectProfilesLeft: z.number() });

function uncounted({ message }: Unusable): Warning {
  return {
    code: "PROJECT_PROFILE_UNREADABLE",
    message: `More projects than counted may use the Profile. ${message}`,
  };
}

function deleteCommand({ profiles, auth }: ProfileScope): FrameworkCommand {
  return {
    description:
      auth === null
        ? "Remove a Profile and the values it holds"
        : "Remove a Profile, and the values and the sign-in it holds",
    input: deleteInput,
    output: deleted,
    execution: { effect: "destructive", idempotency: "natural" },
    cli: { positional: ["profile"] },
    errors: [
      "NOT_FOUND",
      "USER_ACTION_REQUIRED",
      ...(auth === null ? [] : (["UNAVAILABLE"] as const)),
    ],
    profile: "argument",
    refusal: null,
    run: async ({ input, signal, report }): Promise<z.output<typeof deleted> | Failed> => {
      const { profile } = z.object(deleteInput).parse(input);
      let signedOut = false;
      const signOut = async (): Promise<Attempt<unknown, TurnProblem>> => {
        if (auth === null) return { ok: true, value: null };
        const taken = await auth.signIns.turn(profile, signal);
        if (!taken.ok) return taken;
        using turn = taken.value;
        const forgotten = await turn.forget(signal);
        const warning = forgotten.ok ? forgotten.value.warning : null;
        if (warning !== null) report(warning);
        signedOut = forgotten.ok && forgotten.value.removed;
        return forgotten;
      };
      const removed = await profiles.remove(profile, signOut);
      if (removed.ok) {
        const { count, unread } = removed.value;
        if (unread !== null) report(uncounted(unread));
        return { profile, projectProfilesLeft: count };
      }
      const { problem } = removed;
      const { message } = problem;
      return problem.code === "UNAVAILABLE"
        ? fail(problem.code, { message, ...problem.details })
        : fail(problem.code, { message, outcome: signedOut ? "partial" : "not_applied" });
    },
  };
}

/** One of the framework's `self profile` commands, bound to the Profiles it serves. */
export function profileCommand(name: ProfileCommandName, scope: ProfileScope): FrameworkCommand {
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
