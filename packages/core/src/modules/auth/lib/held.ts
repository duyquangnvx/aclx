import { join } from "node:path";

import { z } from "zod";

import type { Secrets } from "../../secrets/secrets.ts";
import { type Account, accountSchema } from "../../definition/auth.ts";
import { type Attempt, failed, type Unusable } from "../../envelope/attempt.ts";
import type { Warning } from "../../envelope/envelope.ts";
import type { Obstacle } from "../../envelope/obstacle.ts";
import { type Written, writtenSchema } from "../../settings/settings.ts";
import { openStore } from "../../profiles/store.ts";
import { appDirs, type Surroundings } from "../../workspace/dirs.ts";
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

/** Why a process cannot change a Sign-in: the lock cannot be written, another process has it for too long, or the Run was stopped first. */
export type TurnProblem = Unusable | Extract<Obstacle, { readonly code: "UNAVAILABLE" }>;

/** What kept a change from being complete, and what it says about the change. */
export type Unfinished<P> = {
  readonly obstacle: P;
  readonly outcome: "not_applied" | "partial";
};

/** What `forget` needs of the Run: `report` gets the warning when the server did not confirm the end. */
export type Ending = {
  readonly signal: AbortSignal;
  readonly report: (warning: Warning) => void;
};

type Forgotten = { readonly signIn: boolean; readonly waiting: boolean };

/** What may change in the turn of one Profile, for work that takes no second turn, since that would wait for the first one. Whatever gets tokens calls `canKeep` before it asks for them, as they are given once, and passes them to `keep` first, which notes them in `secrets`. */
export interface Turn {
  readonly waiting: WaitingInTurn;
  canKeep(): Promise<Attempt<null>>;
  keep(signIn: SignIn, secrets: Secrets): Promise<Attempt<null>>;
  given(secrets: Secrets): Promise<Attempt<SignIn | null>>;
  name(signIn: SignIn, account: Account): Promise<Attempt<null>>;
  forget(ending: Ending): Promise<Attempt<Forgotten, Unfinished<Unusable>>>;
  drop(grant: Grant): Promise<Attempt<null>>;
}

type Asking<N> = {
  readonly profile: string;
  readonly signal: AbortSignal;
  readonly without: (problem: TurnProblem) => N;
};

/** What each Profile holds about signing in, where whatever gives out a secret notes it in `secrets` first. `inTurn` does the work once no other process changes what the Profile holds, and gives the result of `without` when the turn does not come or the signal is aborted before that. */
export interface Held {
  facts(profile: string): Promise<Attempt<SignInFacts | null>>;
  signIn(profile: string, secrets: Secrets): Promise<Attempt<SignIn | null>>;
  waits(profile: string, secrets: Secrets): Promise<Attempt<Found | null>>;
  cameFrom(profile: string, id: string, secrets: Secrets): Promise<Attempt<SignIn | null>>;
  inTurn<R, N>(asking: Asking<N>, work: (turn: Turn) => Promise<R>): Promise<R | N>;
}

const NOT_REVOKED: Warning = {
  code: "REVOKE_FAILED",
  message:
    "The sign-in is removed here, but the server did not confirm that it ended it, so its tokens may still work",
};

const WITHOUT_TURN = {
  busy: "Another call still changes",
  stopped: "The call ended before it could read or change",
};

function withoutTurn(why: keyof typeof WITHOUT_TURN, profile: string): TurnProblem {
  const message = `${WITHOUT_TURN[why]} the sign-in of the Profile '${profile}'`;
  return { code: "UNAVAILABLE", message, details: { cause: "timeout" } };
}

/** The failure of a change that changed nothing. */
export function unchanged<P>(obstacle: P): Attempt<never, Unfinished<P>> {
  return failed({ obstacle, outcome: "not_applied" });
}

/** The failure of a change that had already signed the Profile out. */
export function partlySignedOut<P extends Obstacle>(obstacle: P): Attempt<never, Unfinished<P>> {
  const message = `The Profile is signed out. ${obstacle.message}`;
  return failed({ obstacle: { ...obstacle, message }, outcome: "partial" });
}

function isSame(one: SignIn, other: SignIn): boolean {
  return one.grant === null ? one.token === other.token : one.grant.from === other.grant?.from;
}

function noteTokens({ token, grant }: SignIn, secrets: Secrets): void {
  secrets.note(token);
  secrets.note(grant?.refreshToken);
}

async function endAtServer(
  file: Attempt<SignIn | null>,
  signal: AbortSignal,
): Promise<Warning | null> {
  if (!file.ok) return NOT_REVOKED;
  const { value: signIn } = file;
  if (signIn === null || signIn.grant === null) return null;
  const { provider, refreshToken: refresh } = signIn.grant;
  const problem = await revoke(provider, { access: signIn.token, refresh }, signal);
  return problem === null
    ? null
    : { ...NOT_REVOKED, message: `${NOT_REVOKED.message}. ${problem.message}` };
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
      forget: async ({ signal, report }) => {
        const before = await files.read(profile);
        const removed = await files.remove(profile);
        if (!removed.ok) return unchanged(removed.problem);
        const { value: signIn } = removed;
        const stopped = await waiting.forget();
        const warning = signIn ? await endAtServer(before, signal) : null;
        if (warning !== null) report(warning);
        if (stopped.ok) return { ok: true, value: { signIn, waiting: stopped.value } };
        return signIn ? partlySignedOut(stopped.problem) : unchanged(stopped.problem);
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
        const { problem } = taken;
        return without(typeof problem === "string" ? withoutTurn(problem, profile) : problem);
      }
      using untilDone = new DisposableStack();
      untilDone.use(taken.value);
      return await work(turnOf(profile));
    },
  };
}
