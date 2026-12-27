import type { Secrets } from "../binding/secrets.ts";
import type { Outlast } from "../definition/framework-command.ts";
import { type Attempt, failed } from "../envelope/attempt.ts";
import type { Written } from "../settings/settings.ts";
import { type Browser, redeemCode } from "./browser.ts";
import { type Clock, pause } from "./clock.ts";
import { pollDevice } from "./device.ts";
import type { Held, SignIn, TurnProblem } from "./held.ts";
import { type Answer, hearAnswer } from "./listener.ts";
import {
  type OAuthError,
  type ProviderProblem,
  rejected,
  type TokenAnswer,
  unavailable,
} from "./provider.ts";
import { type Brought, type End, type Found, type Pace, type Waiting } from "./waiting.ts";

type Method = Waiting["approval"]["method"];

/** Why no Sign-in comes any more: nothing waits, the Waiting sign-in is for another `server` than the one asked for, or it ended without tokens. The Profile got another server before this call or, with `serverChangedMeanwhile`, during it. */
export type Ended =
  | { readonly kind: "ended"; readonly why: "nothingWaits" }
  | {
      readonly kind: "ended";
      readonly why: "serverChanged" | "serverChangedMeanwhile";
      readonly method: Method;
      readonly server: Written;
    }
  | { readonly kind: "ended"; readonly why: End; readonly method: Method };

type Finished =
  | { readonly kind: "signedIn"; readonly signIn: SignIn }
  | Ended
  | { readonly kind: "waits" };

type Finishing = {
  readonly profile: string;
  readonly server: Written;
  readonly secrets: Secrets;
  readonly signal: AbortSignal;
  readonly outlast: Outlast;
};

type FinishProblem = ProviderProblem | TurnProblem;

/**
 * Carries the Waiting sign-in of a Profile to its end, whichever method it has and whatever takes its place meanwhile.
 * Then there is a Sign-in, which is stored, or it `ended` without one. It still `waits` when the signal was aborted
 * before that. After a problem with a file, the server or the turn, the next call goes on from where this one came to.
 */
export type Finish = (run: Finishing) => Promise<Attempt<Finished, FinishProblem>>;

type Done = Attempt<null, FinishProblem>;

const DONE: Done = { ok: true, value: null };

const NOTHING_WAITS: Finished = { kind: "ended", why: "nothingWaits" };

type Told = {
  readonly pace: Pace;
  readonly end: End | null;
  readonly problem: ProviderProblem | null;
};

const WAITS: Told = { pace: "same", end: null, problem: null };

type ToldBy = Readonly<Partial<Record<OAuthError, Told>>>;

const TOLD_BY_ERROR: Readonly<Record<Method, ToldBy>> = {
  browser: { invalid_grant: { ...WAITS, end: "unknown" } },
  device: {
    authorization_pending: WAITS,
    slow_down: { ...WAITS, pace: "slower" },
    access_denied: { ...WAITS, end: "denied" },
    expired_token: { ...WAITS, end: "expired" },
    invalid_grant: { ...WAITS, end: "unknown" },
  },
};

function told(
  answer: Exclude<TokenAnswer, { readonly kind: "granted" }>,
  { provider, approval }: Waiting,
): Told {
  if (answer.kind === "unanswered") {
    const pace = answer.cause === "timeout" ? "backOff" : "same";
    return { pace, end: null, problem: unavailable(provider.token, answer.cause) };
  }
  const known = answer.error === null ? undefined : TOLD_BY_ERROR[approval.method][answer.error];
  return known ?? { ...WAITS, problem: rejected(provider.token, answer) };
}

function broughtBy(answer: Answer): Brought {
  if (typeof answer === "string") return { end: answer };
  return "code" in answer ? answer : { end: "refused" };
}

const NOT_WITH_THE_RUN = new AbortController().signal;

const LONGEST_PAUSE_MS = 1000;

type Means = { readonly cliName: string; readonly held: Held; readonly clock: Clock };

/** Makes the `finish` of the Sign-ins that are `held`. */
export function finishing({ cliName, held, clock }: Means): Finish {
  const mayStillCome = async (
    { profile, secrets }: Finishing,
    { id }: Waiting,
  ): Promise<boolean> => {
    const found = await held.waits(profile, secrets);
    if (!found.ok || found.value === null) return false;
    const { waiting, code, end } = found.value;
    return waiting.id === id && code === null && end === null;
  };

  const canKeep = async ({ profile, signal }: Finishing): Promise<Done> => {
    const taken = await held.turn(profile, signal);
    if (!taken.ok) return taken;
    using turn = taken.value;
    return await turn.canKeep();
  };

  const hear = async (run: Finishing, waiting: Waiting, approval: Browser): Promise<Done> => {
    const { profile, secrets, signal } = run;
    const writable = await canKeep(run);
    if (!writable.ok) return writable;
    return hearAnswer(approval, {
      cliName,
      signal,
      goesOn: async () => mayStillCome(run, waiting),
      keep: async (answer) => {
        if (typeof answer === "object" && "code" in answer) secrets.note(answer.code);
        const taken = await held.turn(profile, NOT_WITH_THE_RUN);
        if (!taken.ok) return taken;
        using turn = taken.value;
        return await turn.waiting.answer(waiting.id, broughtBy(answer));
      },
    });
  };

  const askAndKeep = async (
    { profile, secrets, signal }: Finishing,
    waiting: Waiting,
    request: () => Promise<TokenAnswer>,
  ): Promise<Done> => {
    const { id: from, provider, server } = waiting;
    const taken = await held.turn(profile, signal);
    if (!taken.ok) return taken;
    using turn = taken.value;
    const writable = await turn.canKeep();
    if (!writable.ok) return writable;
    const stored = await held.cameFrom(profile, from, secrets);
    if (!stored.ok) return stored;
    if (stored.value !== null || signal.aborted) return DONE;
    const asked = await turn.waiting.ask(from, async () => {
      const given = await request();
      if (given.kind !== "granted") {
        const { pace, end, problem } = told(given, waiting);
        return { pace, end, answer: problem === null ? DONE : failed(problem) };
      }
      const { access: token, refresh: refreshToken, lifetime } = given.tokens;
      const grant = { from, refreshToken, lifetime, provider };
      const kept: Done = await turn.keep({ server, token, account: null, grant }, secrets);
      return { pace: "same", end: null, answer: kept };
    });
    return asked.ok ? (asked.value ?? DONE) : asked;
  };

  const givenInstead = async ({
    profile,
    server,
    secrets,
    signal,
  }: Finishing): Promise<Attempt<Finished | null, FinishProblem>> => {
    const taken = await held.turn(profile, signal);
    if (!taken.ok) return taken;
    using turn = taken.value;
    const next = await held.waits(profile, secrets);
    if (!next.ok) return next;
    if (next.value !== null) return DONE;
    const given = await turn.given(secrets);
    if (!given.ok) return given;
    const { value: signIn } = given;
    const isForServer = signIn !== null && signIn.server === server;
    return { ok: true, value: isForServer ? { kind: "signedIn", signIn } : NOTHING_WAITS };
  };

  const resultOf = async (
    { profile, server, secrets, signal }: Finishing,
    { waiting, end }: Found,
    hasWaited: boolean,
  ): Promise<Attempt<Finished | null>> => {
    const { method } = waiting.approval;
    if (waiting.server !== server) {
      const { server: startedFor } = waiting;
      const why = hasWaited ? "serverChangedMeanwhile" : "serverChanged";
      return { ok: true, value: { kind: "ended", why, method, server: startedFor } };
    }
    const stored = await held.cameFrom(profile, waiting.id, secrets);
    if (!stored.ok) return stored;
    if (stored.value !== null) {
      return { ok: true, value: { kind: "signedIn", signIn: stored.value } };
    }
    if (end !== null) return { ok: true, value: { kind: "ended", why: end, method } };
    return { ok: true, value: signal.aborted ? { kind: "waits" } : null };
  };

  const goOn = async (run: Finishing, { waiting, code, dueInMs }: Found): Promise<Done> => {
    const { signal, outlast } = run;
    const { provider, approval } = waiting;
    let request: () => Promise<TokenAnswer>;
    if (approval.method === "device") {
      request = async () => pollDevice(provider, approval, clock);
    } else if (code === null) {
      return outlast(async () => hear(run, waiting, approval));
    } else {
      request = async () => redeemCode(provider, approval, code, clock);
    }
    if (dueInMs > 0) {
      await pause(Math.min(dueInMs, LONGEST_PAUSE_MS), signal);
      return DONE;
    }
    return outlast(async () => askAndKeep(run, waiting, request));
  };

  return async (run) => {
    const { profile, secrets } = run;
    for (let hasWaited = false; ; hasWaited = true) {
      const found = await held.waits(profile, secrets);
      if (!found.ok) return found;
      const { value: now } = found;
      if (now === null && !hasWaited) return { ok: true, value: NOTHING_WAITS };
      const result = now === null ? await givenInstead(run) : await resultOf(run, now, hasWaited);
      if (!result.ok) return result;
      if (result.value !== null) return { ok: true, value: result.value };
      if (now === null) continue;
      const done = await goOn(run, now);
      if (!done.ok) return done;
    }
  };
}
