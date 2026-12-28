import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import type { Shape } from "../binding/binding.ts";
import {
  type Account,
  accountSchema,
  type AuthDeclaration,
  type LoadedAuthOptions,
  tokenInUse,
} from "../definition/auth.ts";
import { type Attempt, failed, needsPerson, type Unusable } from "../envelope/attempt.ts";
import type { Warning } from "../envelope/envelope.ts";
import type { Obstacle } from "../envelope/obstacle.ts";
import type { Host } from "../host/host.ts";
import { type Choice, chosenProfile, type Missing, openProfiles } from "../settings/profiles.ts";
import { type SourcedSetting, type Written, writtenSchema } from "../settings/settings.ts";
import {
  otherServerInVariable,
  serverIn,
  type SignIn,
  type SignIns,
  type Target,
} from "./sign-ins.ts";
import { unencrypted } from "./tokens.ts";

/** The CLI that the `self auth` commands sign in, and the Host they run on. */
export type AuthScope = {
  readonly cli: { readonly name: string; readonly settings: Shape; readonly auth: AuthDeclaration };
  readonly host: Host;
};

const NOT_IDENTIFIED: Warning = {
  code: "IDENTIFY_FAILED",
  message:
    "The sign-in is stored, but the service did not say whose account it is, so the token may not work",
};

/** Why nobody signs in while a token in the environment would be used instead. */
export function variableWins({ cli, host }: AuthScope): Obstacle | null {
  const variable = tokenInUse(cli, host.env);
  if (variable === null) return null;
  const message = `${variable} is set, and every command would use that token and not the one stored here. Ask the user to unset it first`;
  return needsPerson(message);
}

function serverFor(profile: string | null, setting: SourcedSetting): Attempt<Written> {
  const { key, value, source, withoutVariable } = setting;
  if (value === null) {
    const message = `A sign-in is for one server, and nothing gives '${key}'. Ask the user for it`;
    return failed(needsPerson(message));
  }
  const own = withoutVariable.value;
  if (profile !== null && source === "variable" && own !== null && own !== value) {
    return failed(otherServerInVariable(setting, `the Profile '${profile}' is for ${String(own)}`));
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

/** Decides the server that a sign-in is for, by the Profile and the variables of the Run. `toStore` is empty for a default that no written value gives. */
export async function targetOf(
  { cli: { name, settings, auth }, host }: AuthScope,
  choice: Choice,
): Promise<Attempt<Target, Missing | Unusable>> {
  const resolved = await openProfiles({ name, settings }, host).settingsWith(choice);
  if (!resolved.ok) return resolved;
  const { sourced, read } = resolved.value;
  if (!read.ok) return failed(needsPerson(read.message));
  const profile = chosenProfile(choice);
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
  const target = { server: server.value, toStore: held ? null : toStore, options };
  return { ok: true, value: { ...target, isForNewProfile: profile === null } };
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
  readonly report: (warning: Warning) => void;
};

/** The result of a Sign-in that is stored, with its account, which the app is asked for unless it is known. */
export async function identified(stored: Stored): Promise<SignedIn> {
  const { profile, signIn, signIns, identify, signal, report } = stored;
  const { server, token, account: known } = signIn;
  if (known !== null || identify === undefined) return { profile, server, account: known };
  const account = await accountOf(identify, token, signal);
  const named = account === null ? null : await signIns.name(profile, signIn, account, signal);
  if (named?.ok !== true) report(NOT_IDENTIFIED);
  return { profile, server, account };
}
