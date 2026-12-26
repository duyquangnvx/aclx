import { join } from "node:path";

import { z } from "zod";

import { bashLine, renderInput } from "../binding/binding.ts";
import {
  type Account,
  type AuthDeclaration,
  type SIGN_IN_SOURCES,
  tokenVariable,
  waitsForPerson,
} from "../definition/auth.ts";
import type { SuggestedCommand } from "../envelope/catalog.ts";
import type { Warning } from "../envelope/envelope.ts";
import type { Refusal } from "../envelope/refusal.ts";
import type { Host } from "../host/host.ts";
import { type SourcedSetting, type Written, writtenSchema } from "../settings/settings.ts";
import { type Attempt, needsPerson, openStore } from "../settings/store.ts";
import { appDirs } from "../workspace/dirs.ts";
import { variableIn } from "../workspace/variable.ts";
import { type Provider, providerSchema, revoke } from "./provider.ts";
import { accessTokenSchema, TOKEN_CHARACTERS, unencrypted } from "./tokens.ts";
import { openWaiting } from "./waiting.ts";

export const accountSchema: z.ZodType<Account> = z.object({ id: z.string(), name: z.string() });

type SignInFacts = { readonly server: Written; readonly account: Account | null };

type Grant = {
  readonly from: string;
  readonly refreshToken: string | null;
  readonly expiresAt: number | null;
  readonly provider: Provider;
};

type SignIn = SignInFacts & { readonly token: string; readonly grant: Grant | null };

const fileSchema: z.ZodType<SignIn> = z.strictObject({
  server: writtenSchema,
  token: accessTokenSchema,
  account: accountSchema.nullable(),
  grant: z
    .strictObject({
      from: z.string(),
      refreshToken: accessTokenSchema.nullable(),
      expiresAt: z.number().nullable(),
      provider: providerSchema,
    })
    .nullable(),
});

type Standing = {
  readonly source: (typeof SIGN_IN_SOURCES)[number] | null;
  readonly facts: SignInFacts | null;
  readonly access:
    | { readonly ok: true; readonly token: string }
    | { readonly ok: false; readonly refusal: Refusal };
};

/**
 * The Sign-ins of a CLI's Profiles, each in a file of its own beside the Profile's, so that a change of the one never
 * undoes a change of the other. Only `standing` gives a token out, and only for a Run with the server it was kept
 * for, which is the value of the Setting `server` among the `sourced` ones; `profile` is null for a Run without one,
 * and `variable` is where a token comes first from. Its `source` is null when neither the variable nor the Profile
 * has one. `account` is null when nobody could tell whose it is. `keep` replaces a Sign-in, but not a file it cannot
 * read, and `canKeep` finds out before a token is asked for that would then be lost. `cameFrom` gives the Sign-in that
 * a waiting sign-in led to, its token included, which only `identify` may get. `name` adds the account while the token
 * is still the same. `forget` takes away the Sign-in, a file that cannot be read and a sign-in that waits. It asks the
 * server to end the tokens before that, and gives a warning when the server did not. A problem with a file names its
 * path. The `grant` of a Sign-in is what a server gave with the token, or null for a token that a person gave: `from`
 * is the id of the waiting sign-in, `refreshToken` renews the token, which expires at `expiresAt` in milliseconds
 * since the epoch, and `provider` takes the renewal and the revocation.
 */
export interface SignIns {
  readonly variable: string;
  standing(
    profile: string | null,
    sourced: readonly SourcedSetting[],
    server: string,
  ): Promise<Standing>;
  facts(profile: string): Promise<Attempt<SignInFacts | null>>;
  canKeep(profile: string): Promise<Attempt<null>>;
  keep(profile: string, signIn: SignIn): Promise<Attempt<null>>;
  cameFrom(profile: string, waiting: string): Promise<Attempt<SignIn | null>>;
  name(profile: string, token: string, account: Account): Promise<Attempt<null>>;
  forget(profile: string, signal: AbortSignal): Promise<Attempt<Forgotten>>;
}

type Forgotten = { readonly removed: boolean; readonly warning: Warning | null };

const NOT_REVOKED: Warning = {
  code: "REVOKE_FAILED",
  message:
    "The sign-in is removed here, but the server did not confirm that it ended it, so its tokens may still work",
};

/** The Setting that decides the server, out of those of a Run. */
export function serverIn(sourced: readonly SourcedSetting[], key: string): SourcedSetting {
  const server = sourced.find((setting) => setting.key === key);
  if (server === undefined) throw new TypeError(`Expected auth.server '${key}' to be a Setting`);
  return server;
}

function accessTo({ value }: SourcedSetting, token: string): Standing["access"] {
  const refusal = value === null ? null : unencrypted(value);
  return refusal === null ? { ok: true, token } : { ok: false, refusal };
}

async function isEnded(signIn: SignIn | null, signal: AbortSignal): Promise<boolean> {
  if (signIn === null || signIn.grant === null) return true;
  const { provider, refreshToken: refresh } = signIn.grant;
  return revoke(provider, { access: signIn.token, refresh }, signal);
}

function loginCommand(cliName: string, profile: string | null): SuggestedCommand {
  const words = [cliName, "self", "auth", "login"];
  const rendered = renderInput({}, undefined, words, {}, profile === null ? {} : { profile });
  return { command: bashLine(rendered), argv: rendered.argv };
}

type SigningCli = { readonly name: string; readonly auth: Pick<AuthDeclaration, "methods"> };

/** Opens the Sign-ins of the CLI without touching the disk. */
export function openSignIns({ name: cliName, auth }: SigningCli, host: Host): SignIns {
  const { env, cwd, home, platform } = host;
  const directory = join(appDirs({ cliName, env, cwd, home, platform }).config, "sign-ins");
  const files = openStore(directory, "a Sign-in", fileSchema);
  const waiting = openWaiting(cliName, host);
  const variable = tokenVariable(cliName);

  const howToSignIn = (command: string): string =>
    waitsForPerson(auth.methods)
      ? `Run '${command}' and show the user the link that it returns`
      : `Ask the user to put an access token in a file and give its path to '${command} --token-file <path>'`;

  const authRequired = (problem: string, profile: string | null): Refusal => {
    const command = loginCommand(cliName, profile);
    const orVariable =
      profile !== null
        ? ""
        : waitsForPerson(auth.methods)
          ? `, or ask them to set ${variable} for one call`
          : `, or to set ${variable} for one call`;
    const message = `${problem}. ${howToSignIn(command.command)}${orVariable}`;
    return { code: "AUTH_REQUIRED", message, details: null, command };
  };

  const otherServer = (profile: string, kept: Written, server: SourcedSetting): Refusal => {
    const { value, withoutVariable } = server;
    if (server.source === "variable" && value !== withoutVariable.value) {
      return needsPerson(
        `${server.variable} is ${String(value)}, but the Profile '${profile}' is signed in to ${String(kept)}, and its token goes to no other server. Ask the user to unset ${server.variable}, or to sign in to that server with a Profile of its own`,
      );
    }
    const now = value === null ? "not set" : String(value);
    return authRequired(
      `The Profile '${profile}' was signed in to ${String(kept)}, and its '${server.key}' is ${now} since then`,
      profile,
    );
  };

  const inVariable = (token: string, server: SourcedSetting): Standing["access"] => {
    if (TOKEN_CHARACTERS.test(token)) return accessTo(server, token);
    const message = `A sign-in is needed, and ${variable} holds a character that no access token has, such as a line break. Ask the user to set it to an access token`;
    return { ok: false, refusal: { code: "AUTH_REQUIRED", message, details: null } };
  };

  return {
    variable,
    standing: async (profile, sourced, key) => {
      const server = serverIn(sourced, key);
      const given = variableIn(env, variable);
      if (given !== undefined) {
        return { source: "variable", facts: null, access: inVariable(given, server) };
      }
      const none = { source: null, facts: null };
      if (profile === null) {
        const refusal = authRequired("A sign-in is needed, and there is none", null);
        return { ...none, access: { ok: false, refusal } };
      }
      const file = await files.read(profile);
      if (!file.ok) return { ...none, access: { ok: false, refusal: file.problem } };
      if (file.value === null) {
        const problem = `A sign-in is needed, and the Profile '${profile}' has none`;
        return { ...none, access: { ok: false, refusal: authRequired(problem, profile) } };
      }
      const { token, grant: _grant, ...facts } = file.value;
      const access: Standing["access"] =
        facts.server === server.value
          ? accessTo(server, token)
          : { ok: false, refusal: otherServer(profile, facts.server, server) };
      return { source: "profile", facts, access };
    },
    facts: async (profile) => {
      const file = await files.read(profile);
      if (!file.ok || file.value === null) return file;
      const { token: _token, grant: _grant, ...facts } = file.value;
      return { ok: true, value: facts };
    },
    keep: async (profile, signIn) => {
      const before = await files.read(profile);
      return before.ok ? files.write(profile, signIn) : before;
    },
    canKeep: async (profile) => {
      const before = await files.read(profile);
      return before.ok ? files.writable(profile) : before;
    },
    cameFrom: async (profile, id) => {
      const file = await files.read(profile);
      if (!file.ok) return file;
      return { ok: true, value: file.value?.grant?.from === id ? file.value : null };
    },
    name: async (profile, token, account) => {
      const before = await files.read(profile);
      if (!before.ok) return before;
      const { value: signIn } = before;
      return signIn?.token === token
        ? files.write(profile, { ...signIn, account })
        : { ok: true, value: null };
    },
    forget: async (profile, signal) => {
      const stopped = await waiting.forget(profile);
      if (!stopped.ok) return stopped;
      const before = await files.read(profile);
      const ended = before.ok ? await isEnded(before.value, signal) : false;
      const removed = await files.remove(profile);
      if (!removed.ok) return removed;
      const warning = ended ? null : NOT_REVOKED;
      return { ok: true, value: { removed: removed.value, warning } };
    },
  };
}
