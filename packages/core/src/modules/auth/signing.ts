import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import type { Shape } from "../binding/binding.ts";
import {
  type Account,
  type AuthDeclaration,
  type LoadedAuthOptions,
  tokenInUse,
} from "../definition/auth.ts";
import type { Warning } from "../envelope/envelope.ts";
import { fail, type Failed, type HandlerOutcome } from "../envelope/fail.ts";
import type { Refusal } from "../envelope/refusal.ts";
import type { Host } from "../host/host.ts";
import { type Choice, openProfiles } from "../settings/profiles.ts";
import { type SourcedSetting, type Written, writtenSchema } from "../settings/settings.ts";
import { type Attempt, failed, needsPerson } from "../settings/store.ts";
import { accountSchema, serverIn, type SignIn, type SignIns } from "./sign-ins.ts";
import { unencrypted } from "./tokens.ts";

/** The CLI that the `self auth` commands sign in, and the Host they run on. */
export type AuthScope = {
  readonly cli: { readonly name: string; readonly settings: Shape; readonly auth: AuthDeclaration };
  readonly host: Host;
};

export const NO_PROFILE: Choice = { kind: "none" };

const NOT_IDENTIFIED: Warning = {
  code: "IDENTIFY_FAILED",
  message:
    "The sign-in is stored, but the service did not say whose account it is, so the token may not work",
};

export function profileIn(choice: Choice): string | null {
  return choice.kind === "chosen" ? choice.name : null;
}

/** Why nobody signs in while a token in the environment would be used instead. */
export function variableWins({ cli, host }: AuthScope): Refusal | null {
  const variable = tokenInUse(cli, host.env);
  if (variable === null) return null;
  const message = `${variable} is set, and every command would use that token and not the one stored here. Ask the user to unset it first`;
  return needsPerson(message);
}

function serverFor(
  profile: string | null,
  { key, value, source, variable, withoutVariable }: SourcedSetting,
): Attempt<Written> {
  if (value === null) {
    const message = `A sign-in is for one server, and nothing gives '${key}'. Ask the user for it`;
    return failed(needsPerson(message));
  }
  const own = withoutVariable.value;
  if (profile !== null && source === "variable" && own !== null && own !== value) {
    const message = `${variable} is ${String(value)}, but the Profile '${profile}' is for ${String(own)}. Ask the user to unset ${variable}, or to sign in to that server with a Profile of its own`;
    return failed(needsPerson(message));
  }
  const unsafe = unencrypted(value);
  return unsafe === null ? { ok: true, value } : failed(unsafe);
}

function isWrittenFormOf(
  schema: Shape[string] | undefined,
  value: Written,
  used: unknown,
): boolean {
  return schema !== undefined && isDeepStrictEqual(z.safeParse(schema, value).data, used);
}

type Problem = Extract<
  Refusal,
  { readonly code: "NOT_FOUND" | "USER_ACTION_REQUIRED" | "UNAVAILABLE" }
>;

export type Target = {
  readonly server: Written;
  readonly toStore: Readonly<Record<string, Written>> | null;
  readonly options: LoadedAuthOptions;
};

/** Decides the server that a sign-in is for, by the Profile and the variables of the Run. `toStore` is what the Profile lacks so that the next Run has that server too, or null when the Profile names it. It is empty for a default that no written value gives. `options` is what the app's module says about it. */
export async function targetOf(
  { cli: { name, settings, auth }, host }: AuthScope,
  choice: Choice,
): Promise<Attempt<Target, Problem>> {
  const resolved = await openProfiles({ name, settings }, host).settingsWith(choice);
  if (!resolved.ok) return resolved;
  const { sourced, read } = resolved.value;
  if (!read.ok) return failed(needsPerson(read.message));
  const profile = profileIn(choice);
  const setting = serverIn(sourced, auth.server);
  const server = serverFor(profile, setting);
  if (!server.ok) return server;
  const { default: optionsOf } = await auth.load();
  const held = profile !== null && setting.withoutVariable.source === "profile";
  const { [auth.server]: used } = read.settings;
  const toStore = isWrittenFormOf(settings[auth.server], server.value, used)
    ? { [auth.server]: server.value }
    : {};
  const options = optionsOf(read.settings);
  return { ok: true, value: { server: server.value, toStore: held ? null : toStore, options } };
}

/** The failure of a handler that cannot go on for this reason. */
export function failedBy(problem: Problem, outcome: HandlerOutcome = "not_applied"): Failed {
  const { message } = problem;
  return problem.code === "UNAVAILABLE"
    ? fail(problem.code, { message, outcome, ...problem.details })
    : fail(problem.code, { message, outcome });
}

export type SignedIn = {
  readonly profile: string;
  readonly server: Written;
  readonly account: Account | null;
};

export const signedInSchema: z.ZodType<SignedIn> = z.object({
  profile: z.string(),
  server: writtenSchema,
  account: accountSchema.nullable(),
});

async function accountOf(
  identify: NonNullable<LoadedAuthOptions["identify"]>,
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

type Stored = {
  readonly profile: string;
  readonly signIn: SignIn;
  readonly signIns: SignIns;
  readonly identify: LoadedAuthOptions["identify"];
  readonly signal: AbortSignal;
  readonly report: ((warning: Warning) => void) | undefined;
};

async function nameIn(
  { profile, signIn, signIns, signal }: Stored,
  account: Account,
): Promise<boolean> {
  const taken = await signIns.turn(profile, signal);
  if (!taken.ok) return false;
  using turn = taken.value;
  return (await turn.name(signIn, account)).ok;
}

/** The result of a Sign-in that is stored, with its account, which the app is asked for unless it is known. */
export async function identified(stored: Stored): Promise<SignedIn> {
  const { profile, signIn, identify, signal, report } = stored;
  const { server, token, account: known } = signIn;
  if (known !== null || identify === undefined) return { profile, server, account: known };
  const account = await accountOf(identify, token, signal);
  const named = account !== null && (await nameIn(stored, account));
  if (!named) report?.(NOT_IDENTIFIED);
  return { profile, server, account };
}
