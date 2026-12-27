import { join } from "node:path";

import { z } from "zod";

import type { Secrets } from "../binding/secrets.ts";
import { type Account, accountSchema } from "../definition/auth.ts";
import type { Attempt, Unusable } from "../envelope/attempt.ts";
import type { Warning } from "../envelope/envelope.ts";
import type { Refusal } from "../envelope/refusal.ts";
import { type Written, writtenSchema } from "../settings/settings.ts";
import { openStore } from "../settings/store.ts";
import { appDirs, type Surroundings } from "../workspace/dirs.ts";
import type { Clock } from "./clock.ts";
import {
  type Lifetime,
  lifetimeSchema,
  type Provider,
  providerSchema,
  revoke,
} from "./provider.ts";
import { accessTokenSchema } from "./tokens.ts";
import { openTurns } from "./turns.ts";
import { type Found, openWaiting, secretsOf, type WaitingInTurn } from "./waiting.ts";

export type SignInFacts = { readonly server: Written; readonly account: Account | null };

/** What a server gave with a token. `from` is the `id` of the Waiting sign-in that led to it. */
export type Grant = {
  readonly from: string;
  readonly refreshToken: string | null;
  readonly lifetime: Lifetime | null;
  readonly provider: Provider;
};

/** A Sign-in with its token. `grant` is null for a token that a person gave. */
export type SignIn = SignInFacts & { readonly token: string; readonly grant: Grant | null };

const fileSchema: z.ZodType<SignIn> = z.strictObject({
  server: writtenSchema,
  token: accessTokenSchema,
  account: accountSchema.nullable(),
  grant: z
    .strictObject({
      from: z.string(),
      refreshToken: accessTokenSchema.nullable(),
      lifetime: lifetimeSchema.nullable(),
      provider: providerSchema,
    })
    .nullable(),
});

/** Why a process cannot change a Sign-in: the lock cannot be written, or another process has it for too long. */
export type TurnProblem = Unusable | Extract<Refusal, { readonly code: "UNAVAILABLE" }>;

/** What `forget` did: whether there was a Sign-in to remove, and the warning when its server did not confirm the end. */
export type Forgotten = { readonly removed: boolean; readonly warning: Warning | null };

/**
 * What may change in the turn of one Profile. Whoever has it asks for no other one.
 *
 * - `canKeep`: comes before a token is asked for, which would be lost if `keep` then failed.
 * - `keep`: notes the tokens of the Sign-in in `secrets`, the refresh token too, and then stores it. Whatever gets tokens
 *   passes them here first.
 * - `given`: the Sign-in when it is a token that a person gave.
 * - `name`: does nothing when another Sign-in has replaced the given one.
 * - `forget`: asks the server to end the tokens, and warns when it did not. It also takes away a Waiting sign-in and a
 *   file that cannot be read.
 * - `drop`: takes away a Sign-in that its server has ended, with the Waiting sign-in it came from.
 */
export interface Turn {
  readonly waiting: WaitingInTurn;
  canKeep(): Promise<Attempt<null>>;
  keep(signIn: SignIn, secrets: Secrets): Promise<Attempt<null>>;
  given(secrets: Secrets): Promise<Attempt<SignIn | null>>;
  name(signIn: SignIn, account: Account): Promise<Attempt<null>>;
  forget(signal: AbortSignal): Promise<Attempt<Forgotten>>;
  drop(grant: Grant): Promise<Attempt<null>>;
}

type Asking<N> = {
  readonly profile: string;
  readonly signal: AbortSignal;
  readonly without: (problem: TurnProblem) => N;
};

/**
 * What each Profile holds about signing in: at most one Sign-in and one Waiting sign-in. A problem with a file names
 * its path. Whatever gives out a token, a code or what an approval keeps secret notes it in `secrets` first.
 *
 * - `cameFrom`: the Sign-in that the Waiting sign-in with this `id` led to.
 * - `inTurn`: does the work once no other process changes what this Profile holds, and passes the turn on after it.
 *   When the turn does not come, or the signal is aborted before that, the result is that of `without`.
 */
export interface Held {
  facts(profile: string): Promise<Attempt<SignInFacts | null>>;
  signIn(profile: string, secrets: Secrets): Promise<Attempt<SignIn | null>>;
  waits(profile: string, secrets: Secrets): Promise<Attempt<Found | null>>;
  cameFrom(profile: string, waiting: string, secrets: Secrets): Promise<Attempt<SignIn | null>>;
  inTurn<R, N>(asking: Asking<N>, work: (turn: Turn) => Promise<R>): Promise<R | N>;
}

const NOT_REVOKED: Warning = {
  code: "REVOKE_FAILED",
  message:
    "The sign-in is removed here, but the server did not confirm that it ended it, so its tokens may still work",
};

function stillChanging(profile: string): TurnProblem {
  const message = `Another call still changes the sign-in of the Profile '${profile}'`;
  return { code: "UNAVAILABLE", message, details: { cause: "timeout" } };
}

function isSame(one: SignIn, other: SignIn): boolean {
  return one.grant === null ? one.token === other.token : one.grant.from === other.grant?.from;
}

function noteTokens({ token, grant }: SignIn, secrets: Secrets): void {
  secrets.note(token);
  secrets.note(grant?.refreshToken);
}

async function isEnded(signIn: SignIn | null, signal: AbortSignal): Promise<boolean> {
  if (signIn === null || signIn.grant === null) return true;
  const { provider, refreshToken: refresh } = signIn.grant;
  return revoke(provider, { access: signIn.token, refresh }, signal);
}

/** Opens what the Profiles of a CLI hold without touching the disk. */
export function openHeld(cliName: string, host: Surroundings, clock: Clock): Held {
  const directory = appDirs({ ...host, cliName }).config;
  const files = openStore(join(directory, "sign-ins"), "a Sign-in", fileSchema);
  const turns = openTurns(join(directory, "sign-in-turns"));
  const waitingSignIns = openWaiting(cliName, host, clock);

  const readNoted = async (profile: string, secrets: Secrets): Promise<Attempt<SignIn | null>> => {
    const file = await files.read(profile);
    if (file.ok && file.value !== null) noteTokens(file.value, secrets);
    return file;
  };

  const turnOf = (profile: string): Turn => {
    const waiting = waitingSignIns.inTurn(profile);
    return {
      waiting,
      canKeep: async () => {
        const before = await files.read(profile);
        return before.ok ? files.writable(profile) : before;
      },
      keep: async (signIn, secrets) => {
        noteTokens(signIn, secrets);
        const before = await files.read(profile);
        return before.ok ? files.write(profile, signIn) : before;
      },
      given: async (secrets) => {
        const file = await readNoted(profile, secrets);
        if (!file.ok) return file;
        return { ok: true, value: file.value?.grant === null ? file.value : null };
      },
      name: async (signIn, account) => {
        const before = await files.read(profile);
        if (!before.ok) return before;
        const { value: stored } = before;
        return stored !== null && isSame(stored, signIn)
          ? files.write(profile, { ...stored, account })
          : { ok: true, value: null };
      },
      forget: async (signal) => {
        const stopped = await waiting.forget();
        if (!stopped.ok) return stopped;
        const before = await files.read(profile);
        const ended = before.ok ? await isEnded(before.value, signal) : false;
        const removed = await files.remove(profile);
        if (!removed.ok) return removed;
        const warning = ended ? null : NOT_REVOKED;
        return { ok: true, value: { removed: removed.value, warning } };
      },
      drop: async ({ from }) => {
        const found = await waitingSignIns.find(profile);
        const isItsOwn = found.ok && found.value?.waiting.id === from;
        const forgotten = isItsOwn ? await waiting.forget() : found;
        const removed = await files.remove(profile);
        if (!removed.ok) return removed;
        return forgotten.ok ? { ok: true, value: null } : forgotten;
      },
    };
  };

  return {
    facts: async (profile) => {
      const file = await files.read(profile);
      if (!file.ok || file.value === null) return file;
      const { server, account } = file.value;
      return { ok: true, value: { server, account } };
    },
    signIn: readNoted,
    waits: async (profile, secrets) => {
      const found = await waitingSignIns.find(profile);
      if (found.ok && found.value !== null) {
        const { waiting, code } = found.value;
        for (const secret of [...secretsOf(waiting.approval), code]) secrets.note(secret);
      }
      return found;
    },
    cameFrom: async (profile, id, secrets) => {
      const file = await readNoted(profile, secrets);
      if (!file.ok) return file;
      return { ok: true, value: file.value?.grant?.from === id ? file.value : null };
    },
    inTurn: async ({ profile, signal, without }, work) => {
      const taken = await turns.take(profile, signal);
      if (!taken.ok) {
        return without(taken.problem === "busy" ? stillChanging(profile) : taken.problem);
      }
      using untilDone = new DisposableStack();
      untilDone.use(taken.value);
      return await work(turnOf(profile));
    },
  };
}
