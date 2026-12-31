import type { Secrets } from "../../secrets/secrets.ts";
import type { Outlast } from "../../definition/framework-command.ts";
import { type Attempt, failed } from "../../envelope/attempt.ts";
import { pause } from "../../host/pause.ts";
import type { Written } from "../../settings/settings.ts";
import { type Browser, redeemCode } from "./browser.ts";
import type { Clock } from "./clock.ts";
import { pollDevice } from "./device.ts";
import type { Held, SignIn, TurnProblem } from "./held.ts";
import { type Answer, hearAnswer } from "./listener.ts";
import { type OAuthError, type ProviderProblem, rejected, type TokenAnswer } from "./provider.ts";
import { type Brought, type End, type Found, type Pace, type Waiting } from "./waiting.ts";

type Method = Waiting["approval"]["method"];

/** Why no Sign-in comes any more: nothing waits, the Waiting sign-in is for another `server` than the one asked for, or it ended, `completed` when the Profile lost the Sign-in that it led to. The Profile got another server before this call or, with `serverChangedMeanwhile`, during it. */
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

/** Carries the Waiting sign-in of a Profile to its end, and goes on with one for the same server that takes its place. It still `waits` when the signal was aborted before that, and after a problem the next call goes on from where this one came to. */
export type Finish = (run: Finishing) => Promise<Attempt<Finished, FinishProblem>>;

type Step = Attempt<null, FinishProblem>;

const LOOK_AGAIN: Step = { ok: true, value: null };

const NOTHING_WAITS: Finished = { kind: "ended", why: "nothingWaits" };

type NextPoll = {
  readonly pace: Pace;
  readonly end: End | null;
  readonly problem: ProviderProblem | null;
};

const AS_BEFORE: NextPoll = { pace: "same", end: null, problem: null };

type NextPollBy = Readonly<Partial<Record<OAuthError, NextPoll>>>;

const NEXT_POLL_BY_ERROR: Readonly<Record<Method, NextPollBy>> = {
  browser: { invalid_grant: { ...AS_BEFORE, end: "unknown" } },
  device: {
    authorization_pending: AS_BEFORE,
    slow_down: { ...AS_BEFORE, pace: "slower" },
    access_denied: { ...AS_BEFORE, end: "denied" },
    expired_token: { ...AS_BEFORE, end: "expired" },
    invalid_grant: { ...AS_BEFORE, end: "unknown" },
  },
};

function nextPollAfter(
  answer: Exclude<TokenAnswer, { readonly kind: "granted" }>,
  { provider, approval }: Waiting,
): NextPoll {
  if (answer.kind === "unanswered") {
    const { problem, isTimeout } = answer;
    return { pace: isTimeout ? "backOff" : "same", end: null, problem };
  }
  const known =
    answer.error === null ? undefined : NEXT_POLL_BY_ERROR[approval.method][answer.error];
  return known ?? { ...AS_BEFORE, problem: rejected(provider.token, answer) };
}

function broughtBy(answer: Answer): Brought {
  return answer.kind === "code" ? answer : { kind: "end", end: answer.kind };
}

const NOT_WITH_THE_RUN = new AbortController().signal;

const LONGEST_PAUSE_MS = 1000;

/** What a step without a turn gives. A stopped Run looks again, so that it ends with what the Profile then holds, such as a sign-in that still waits. */
function withoutTurnIn({ signal }: Finishing): (problem: TurnProblem) => Step {
  return (problem) =>
    signal.aborted && problem.code === "UNAVAILABLE" ? LOOK_AGAIN : failed(problem);
}

type FinishingMeans = { readonly cliName: string; readonly held: Held; readonly clock: Clock };

/** Makes the `finish` of the Sign-ins that are `held`. */
export function finishing({ cliName, held, clock }: FinishingMeans): Finish {
  const mayStillCome = async (
    { profile, secrets }: Finishing,
    { id }: Waiting,
  ): Promise<boolean> => {
    const found = await held.waits(profile, secrets);
    if (!found.ok || found.value === null) return false;
    const { waiting, code, end } = found.value;
    return waiting.id === id && code === null && end === null;
  };

  const canKeep = async (run: Finishing): Promise<Step> =>
    held.inTurn({ ...run, without: withoutTurnIn(run) }, async (turn) => turn.canKeep());

  const hear = async (run: Finishing, waiting: Waiting, approval: Browser): Promise<Step> => {
    const { secrets, signal } = run;
    const writable = await canKeep(run);
    if (!writable.ok) return writable;
    return hearAnswer(approval, {
      cliName,
      signal,
      goesOn: async () => mayStillCome(run, waiting),
      keep: async (answer) => {
        if (answer.kind === "code") secrets.note(answer.code);
        return held.inTurn({ ...run, signal: NOT_WITH_THE_RUN, without: failed }, async (turn) =>
          turn.waiting.answer(waiting.id, broughtBy(answer)),
        );
      },
    });
  };

  const askAndKeep = async (
    run: Finishing,
    waiting: Waiting,
    request: () => Promise<TokenAnswer>,
  ): Promise<Step> =>
    held.inTurn({ ...run, without: withoutTurnIn(run) }, async (turn) => {
      const { profile, secrets, signal } = run;
      const { id: from, provider, server } = waiting;
      const writable = await turn.canKeep();
      if (!writable.ok) return writable;
      const stored = await held.cameFrom(profile, from, secrets);
      if (!stored.ok) return stored;
      if (stored.value !== null || signal.aborted) return LOOK_AGAIN;
      const asked = await turn.waiting.ask(from, async () => {
        const given = await request();
        if (given.kind !== "granted") {
          const { pace, end, problem } = nextPollAfter(given, waiting);
          return { pace, end, answer: problem === null ? LOOK_AGAIN : failed(problem) };
        }
        const { access: token, refresh: refreshToken, lifetime } = given.tokens;
        const grant = { from, refreshToken, lifetime, provider };
        const kept: Step = await turn.keep({ server, token, account: null, grant }, secrets);
        return { pace: "same", end: kept.ok ? "completed" : null, answer: kept };
      });
      return asked.ok ? (asked.value ?? LOOK_AGAIN) : asked;
    });

  const givenInstead = async (run: Finishing): Promise<Attempt<Finished | null, FinishProblem>> =>
    held.inTurn({ ...run, without: failed }, async (turn) => {
      const { profile, server, secrets } = run;
      const next = await held.waits(profile, secrets);
      if (!next.ok) return next;
      if (next.value !== null) return LOOK_AGAIN;
      const given = await turn.given(secrets);
      if (!given.ok) return given;
      const { value: signIn } = given;
      const isForServer = signIn !== null && signIn.server === server;
      return { ok: true, value: isForServer ? { kind: "signedIn", signIn } : NOTHING_WAITS };
    });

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

  const goOn = async (run: Finishing, { waiting, code, dueInMs }: Found): Promise<Step> => {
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
      return LOOK_AGAIN;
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
      const step = await goOn(run, now);
      if (!step.ok) return step;
    }
  };
}
