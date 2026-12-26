import { z } from "zod";

import type { Shape } from "../binding/binding.ts";
import {
  type Account,
  type AuthDeclaration,
  type AuthOptions,
  tokenInUse,
} from "../definition/auth.ts";
import type { LoadedCommand } from "../definition/define.ts";
import type { Warning } from "../envelope/envelope.ts";
import { fail, type Failed } from "../envelope/fail.ts";
import type { Refusal } from "../envelope/refusal.ts";
import type { Host } from "../host/host.ts";
import { type Choice, openProfiles } from "../settings/profiles.ts";
import { type SourcedSetting, type Written, writtenSchema } from "../settings/settings.ts";
import { type Attempt, failed } from "../settings/store.ts";
import {
  accessTokenSchema,
  accountSchema,
  openSignIns,
  serverIn,
  unencrypted,
} from "./sign-ins.ts";

export type AuthCommandName = "login" | "logout";

/** The CLI that the `self auth` commands sign in, and the Host they run on. */
export type AuthScope = {
  readonly cli: { readonly name: string; readonly settings: Shape; readonly auth: AuthDeclaration };
  readonly host: Host;
};

const FIRST_PROFILE = "default";

const NO_PROFILE: Choice = { kind: "none" };

const NOT_IDENTIFIED: Warning = {
  code: "IDENTIFY_FAILED",
  message:
    "The sign-in is stored, but the service did not say whose account it is, so the token may not work",
};

function profileIn(choice: Choice): string | null {
  return choice.kind === "chosen" ? choice.name : null;
}

function variableWins({ cli, host }: AuthScope): Refusal | null {
  const variable = tokenInUse(cli, host.env);
  if (variable === null) return null;
  const message = `${variable} is set, and every command would use that token and not the one stored here. Ask the user to unset it first`;
  return { code: "USER_ACTION_REQUIRED", message, details: null };
}

function serverFor(
  profile: string | null,
  { key, value, source, variable, withoutVariable }: SourcedSetting,
): Attempt<Written, string> {
  if (value === null) {
    return failed(`A sign-in is for one server, and nothing gives '${key}'. Ask the user for it`);
  }
  const own = withoutVariable.value;
  if (profile !== null && source === "variable" && own !== null && own !== value) {
    return failed(
      `${variable} is ${String(value)}, but the Profile '${profile}' is for ${String(own)}. Ask the user to unset ${variable}, or to sign in to that server with a Profile of its own`,
    );
  }
  const unsafe = unencrypted(value);
  return unsafe === null ? { ok: true, value } : failed(unsafe.message);
}

async function accountOf(
  identify: NonNullable<AuthOptions["identify"]>,
  token: string,
  signal: AbortSignal,
): Promise<Account | null> {
  try {
    const account = accountSchema.parse(await identify(token, signal));
    return Object.values(account).some((text) => text.includes(token)) ? null : account;
  } catch {
    return null;
  }
}

const loginInput = { token: accessTokenSchema.describe("The access token") };

const signedIn = z.object({
  profile: z.string(),
  server: writtenSchema,
  account: accountSchema.nullable(),
});

type SignedIn = z.output<typeof signedIn>;

function needsPerson(message: string, outcome: "not_applied" | "partial" = "not_applied"): Failed {
  return fail("USER_ACTION_REQUIRED", { message, outcome });
}

function loginCommand(scope: AuthScope): LoadedCommand {
  const { cli, host } = scope;
  const { name, settings, auth } = cli;
  const profiles = openProfiles({ name, settings }, host);
  const signIns = openSignIns(name, host);
  const refusal = variableWins(scope);
  return {
    description: "Sign in with an access token, which the Profile keeps for later commands",
    input: loginInput,
    output: signedIn,
    execution: { effect: "write", idempotency: "natural" },
    cli: { secret: ["token"] },
    errors: ["AMBIGUOUS", "NOT_FOUND", "USER_ACTION_REQUIRED"],
    profile: "stored",
    ...(refusal === null ? {} : { refusal }),
    run: async ({
      input,
      profile: choice = NO_PROFILE,
      signal,
      report,
    }): Promise<SignedIn | Failed> => {
      const { token } = z.object(loginInput).parse(input);
      const chosen = profileIn(choice);
      const resolved = await profiles.settingsWith(choice);
      if (!resolved.ok) return fail(resolved.problem.code, { message: resolved.problem.message });
      const { sourced, read } = resolved.value;
      if (!read.ok) return needsPerson(read.message);
      const setting = serverIn(sourced, auth.server);
      const allowed = serverFor(chosen, setting);
      if (!allowed.ok) return needsPerson(allowed.problem);
      const server = allowed.value;
      const { default: optionsOf } = await auth.load();
      const { identify } = optionsOf(read.settings);

      const profile = chosen ?? FIRST_PROFILE;
      const holdsServer = chosen !== null && setting.withoutVariable.source === "profile";
      if (!holdsServer) {
        const changed = await profiles.change(profile, { [auth.server]: server });
        if (!changed.ok) return needsPerson(changed.problem.message);
      }
      const kept = await signIns.keep(profile, { server, token, account: null });
      if (!kept.ok) {
        return needsPerson(kept.problem.message, holdsServer ? "not_applied" : "partial");
      }
      if (identify === undefined) return { profile, server, account: null };
      const account = await accountOf(identify, token, signal);
      const identified =
        account !== null && (await signIns.keep(profile, { server, token, account })).ok;
      if (!identified) report?.(NOT_IDENTIFIED);
      return { profile, server, account };
    },
  };
}

const signedOut = z.object({ profile: z.string().nullable(), removed: z.boolean() });

function logoutCommand({ cli: { name }, host }: AuthScope): LoadedCommand {
  const signIns = openSignIns(name, host);
  return {
    description: "Forget the sign-in of the Profile, and keep the Profile",
    output: signedOut,
    execution: { effect: "destructive", idempotency: "natural" },
    errors: ["AMBIGUOUS", "NOT_FOUND", "USER_ACTION_REQUIRED"],
    profile: "stored",
    run: async ({ profile: choice = NO_PROFILE }): Promise<z.output<typeof signedOut> | Failed> => {
      const profile = profileIn(choice);
      if (profile === null) return { profile, removed: false };
      const forgotten = await signIns.forget(profile);
      if (!forgotten.ok) return needsPerson(forgotten.problem.message);
      return { profile, removed: forgotten.value };
    },
  };
}

/** One of the framework's `self auth` commands, bound to the CLI and Host it serves. */
export function authCommand(name: AuthCommandName, scope: AuthScope): LoadedCommand {
  switch (name) {
    case "login":
      return loginCommand(scope);
    case "logout":
      return logoutCommand(scope);
  }
}
