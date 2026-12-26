import { join } from "node:path";

import { z } from "zod";

import { bashLine, renderInput } from "../binding/binding.ts";
import { type Account, type SIGN_IN_SOURCES, tokenVariable } from "../definition/auth.ts";
import type { SuggestedCommand } from "../envelope/catalog.ts";
import type { Refusal } from "../envelope/refusal.ts";
import type { Host } from "../host/host.ts";
import { type SourcedSetting, type Written, writtenSchema } from "../settings/settings.ts";
import { type Attempt, needsPerson, openStore } from "../settings/store.ts";
import { appDirs } from "../workspace/dirs.ts";
import { variableIn } from "../workspace/variable.ts";

const ACCESS_TOKEN = /^[\u0020-\u007e]+$/v;

/** An access token has only the characters of RFC 6749, appendix A.12. */
export const accessTokenSchema: z.ZodString = z
  .string()
  .regex(
    ACCESS_TOKEN,
    "Expected an access token, which has no line break and no character outside printable ASCII",
  );

export const accountSchema: z.ZodType<Account> = z.object({ id: z.string(), name: z.string() });

type SignInFacts = { readonly server: Written; readonly account: Account | null };

type SignIn = SignInFacts & { readonly token: string };

const fileSchema = z.strictObject({
  server: writtenSchema,
  token: accessTokenSchema,
  account: accountSchema.nullable(),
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
 * read. `forget` takes such a file away too, and says whether there was one. A problem with a file names its path.
 */
export interface SignIns {
  readonly variable: string;
  standing(
    profile: string | null,
    sourced: readonly SourcedSetting[],
    server: string,
  ): Promise<Standing>;
  facts(profile: string): Promise<Attempt<SignInFacts | null>>;
  keep(profile: string, signIn: SignIn): Promise<Attempt<null>>;
  forget(profile: string): Promise<Attempt<boolean>>;
}

/** The Setting that decides the server, out of those of a Run. */
export function serverIn(sourced: readonly SourcedSetting[], key: string): SourcedSetting {
  const server = sourced.find((setting) => setting.key === key);
  if (server === undefined) throw new TypeError(`Expected auth.server '${key}' to be a Setting`);
  return server;
}

const LOOPBACK = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/v;

/** Why no token may go to a server: RFC 6750, section 5.3, wants TLS, and only a loopback address does without. */
export function unencrypted(server: Written): Refusal | null {
  if (typeof server !== "string" || !URL.canParse(server)) return null;
  const { protocol, hostname } = new URL(server);
  if (protocol !== "http:" || LOOPBACK.test(hostname)) return null;
  return needsPerson(
    `No token goes to ${server}, since others can read what is sent without https. Ask the user for an https address`,
  );
}

function accessTo({ value }: SourcedSetting, token: string): Standing["access"] {
  const refusal = value === null ? null : unencrypted(value);
  return refusal === null ? { ok: true, token } : { ok: false, refusal };
}

function loginCommand(cliName: string, profile: string | null): SuggestedCommand {
  const words = [cliName, "self", "auth", "login"];
  const rendered = renderInput({}, undefined, words, {}, profile === null ? {} : { profile });
  return { command: bashLine(rendered), argv: rendered.argv };
}

/** Opens the Sign-ins of the CLI without touching the disk. */
export function openSignIns(
  cliName: string,
  { env, cwd, home, platform }: Pick<Host, "env" | "cwd" | "home" | "platform">,
): SignIns {
  const directory = join(appDirs({ cliName, env, cwd, home, platform }).config, "sign-ins");
  const files = openStore(directory, "a Sign-in", fileSchema);
  const variable = tokenVariable(cliName);

  const authRequired = (problem: string, profile: string | null): Refusal => {
    const command = loginCommand(cliName, profile);
    const orVariable = profile === null ? `, or to set ${variable} for one call` : "";
    const message = `${problem}. Ask the user to put an access token in a file and give its path to '${command.command} --token-file <path>'${orVariable}`;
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
    if (ACCESS_TOKEN.test(token)) return accessTo(server, token);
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
      const { token, ...facts } = file.value;
      const access: Standing["access"] =
        facts.server === server.value
          ? accessTo(server, token)
          : { ok: false, refusal: otherServer(profile, facts.server, server) };
      return { source: "profile", facts, access };
    },
    facts: async (profile) => {
      const file = await files.read(profile);
      if (!file.ok || file.value === null) return file;
      const { token: _token, ...facts } = file.value;
      return { ok: true, value: facts };
    },
    keep: async (profile, signIn) => {
      const before = await files.read(profile);
      return before.ok ? files.write(profile, signIn) : before;
    },
    forget: async (profile) => files.remove(profile),
  };
}
