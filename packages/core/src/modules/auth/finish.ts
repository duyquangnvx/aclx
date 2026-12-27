import type { Secrets } from "../binding/secrets.ts";
import { waitingMethods } from "../definition/auth.ts";
import type { FrameworkCommand } from "../definition/framework-command.ts";
import { type Attempt, failed, failedBy } from "../envelope/attempt.ts";
import { fail, type Failed } from "../envelope/fail.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { chosenProfile } from "../settings/profiles.ts";
import { type Browser, redeemCode } from "./browser.ts";
import { clockOf, pause } from "./clock.ts";
import { pollDevice } from "./device.ts";
import { type Answer, hearAnswer } from "./listener.ts";
import {
  type OAuthError,
  type ProviderProblem,
  rejected,
  type TokenAnswer,
  unavailable,
} from "./provider.ts";
import { openSignIns, type SignIn, type TurnProblem } from "./sign-ins.ts";
import {
  type AuthScope,
  identified,
  type SignedIn,
  signedInSchema,
  targetOf,
  variableWins,
} from "./signing.ts";
import { type Brought, type End, type Pace, secretsOf, type Waiting } from "./waiting.ts";

const LOGIN = "self auth login";

const ENDED: Readonly<Record<End, string>> = {
  denied: "The user denied the sign-in",
  expired: "The time to approve the sign-in is over",
  unknown: "The server does not know the sign-in any more",
  failed: "The server could not complete the sign-in",
  refused: "The server refused the link of the sign-in",
  otherServer:
    "The answer to the sign-in came from another server than the one that was asked, so nothing was sent to either",
  portTaken: "Another program has taken the port where the answer of the browser would arrive",
};

type Told = {
  readonly pace: Pace;
  readonly end: End | null;
  readonly problem: ProviderProblem | null;
};

const WAITS: Told = { pace: "same", end: null, problem: null };

type ToldBy = Readonly<Partial<Record<OAuthError, Told>>>;

const TOLD_BY_ERROR: Readonly<Record<Waiting["approval"]["method"], ToldBy>> = {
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

type Done = Attempt<null, ProviderProblem>;

const DONE: Done = { ok: true, value: null };

function stillWaits(): Failed {
  const message = "The sign-in still waits for the user, so run the same command again";
  return fail("UNAVAILABLE", { message, cause: "timeout" });
}

/** `self auth finish`: waits until the person has approved, and stores what the server gives. */
export function finishCommand(scope: AuthScope): FrameworkCommand {
  const { cli, host } = scope;
  const clock = clockOf(host);
  const signIns = openSignIns(cli, host, clock);
  const refusal = variableWins(scope);
  const [byItself, ...others] = waitingMethods(cli.auth.methods);

  const signInAgain = (problem: string, method = byItself): Failed => {
    const message = `${problem}. Start a new sign-in with the command in 'recovery', and show the user its link`;
    const input = others.some((other) => other === method) ? { method } : {};
    return fail("AUTH_REQUIRED", { message, command: suggestion(LOGIN, input) });
  };

  const mayStillCome = async (profile: string, { id }: Waiting): Promise<boolean> => {
    const found = await signIns.waits(profile);
    if (!found.ok || found.value === null) return false;
    const { waiting, code, end } = found.value;
    return waiting.id === id && code === null && end === null;
  };

  const canKeep = async (profile: string, signal: AbortSignal): Promise<Done> => {
    const taken = await signIns.turn(profile, signal);
    if (!taken.ok) return taken;
    using turn = taken.value;
    return await turn.canKeep();
  };

  const hear = async (
    profile: string,
    waiting: Waiting,
    approval: Browser,
    signal: AbortSignal,
  ): Promise<Done> => {
    const writable = await canKeep(profile, signal);
    if (!writable.ok) return writable;
    return hearAnswer(approval, {
      cliName: cli.name,
      signal,
      goesOn: async () => mayStillCome(profile, waiting),
      keep: async (answer) => {
        const taken = await signIns.turn(profile, NOT_WITH_THE_RUN);
        if (!taken.ok) return taken;
        using turn = taken.value;
        return await turn.waiting.answer(waiting.id, broughtBy(answer));
      },
    });
  };

  const instead = async (
    profile: string,
    signal: AbortSignal,
  ): Promise<Attempt<SignIn | "waits" | null, TurnProblem>> => {
    const taken = await signIns.turn(profile, signal);
    if (!taken.ok) return taken;
    using turn = taken.value;
    const next = await signIns.waits(profile);
    if (!next.ok) return next;
    return next.value === null ? await turn.given() : { ok: true, value: "waits" };
  };

  const askAndKeep = async (
    profile: string,
    waiting: Waiting,
    request: () => Promise<TokenAnswer>,
    secrets: Secrets,
    signal: AbortSignal,
  ): Promise<Done> => {
    const { id: from, provider, server } = waiting;
    const taken = await signIns.turn(profile, signal);
    if (!taken.ok) return taken;
    using turn = taken.value;
    const writable = await turn.canKeep();
    if (!writable.ok) return writable;
    const stored = await signIns.cameFrom(profile, from);
    if (!stored.ok) return stored;
    if (stored.value !== null || signal.aborted) return DONE;
    const asked = await turn.waiting.ask(from, async () => {
      const given = await request();
      if (given.kind !== "granted") {
        const { pace, end, problem } = told(given, waiting);
        return { pace, end, answer: problem === null ? DONE : failed(problem) };
      }
      const { access: token, refresh: refreshToken, lifetime } = given.tokens;
      secrets.note(token);
      if (refreshToken !== null) secrets.note(refreshToken);
      const grant = { from, refreshToken, lifetime, provider };
      const kept: Done = await turn.keep({ server, token, account: null, grant });
      return { pace: "same", end: null, answer: kept };
    });
    return asked.ok ? (asked.value ?? DONE) : asked;
  };

  return {
    description: "Wait until the user has approved the sign-in that 'login' started, and store it",
    output: signedInSchema,
    execution: { effect: "write", idempotency: "natural" },
    errors: ["AMBIGUOUS", "NOT_FOUND", "USER_ACTION_REQUIRED", "AUTH_REQUIRED", "UNAVAILABLE"],
    profile: "stored",
    refusal,
    run: async (args): Promise<SignedIn | Failed> => {
      const { profile: choice, signal, report, secrets, outlast } = args;
      const profile = chosenProfile(choice);
      if (profile === null) return signInAgain("No sign-in was started, and there is no Profile");
      const target = await targetOf(scope, choice);
      if (!target.ok) return failedBy(target.problem);
      const { server, options } = target.value;
      if (options.clientSecret !== undefined) secrets.note(options.clientSecret);

      const { identify } = options;
      const signedIn = async (signIn: SignIn): Promise<SignedIn> =>
        identified({ profile, signIn, signIns, identify, signal, report });

      for (let hasWaited = false; ; hasWaited = true) {
        const found = await signIns.waits(profile);
        if (!found.ok) return failedBy(found.problem);
        if (found.value === null) {
          const now = hasWaited ? await instead(profile, signal) : DONE;
          if (!now.ok) return failedBy(now.problem);
          if (now.value === "waits") continue;
          if (now.value?.server === server) return signedIn(now.value);
          return signInAgain(`No sign-in was started for the Profile '${profile}'`);
        }
        const { waiting, code, end, dueInMs } = found.value;
        const { provider, approval } = waiting;
        for (const secret of [...secretsOf(approval), code]) secrets.note(secret);
        if (waiting.server !== server) {
          const problem = `The sign-in was started for ${String(waiting.server)}, and the Profile '${profile}' is for ${String(server)} since then`;
          return signInAgain(problem, approval.method);
        }
        const stored = await signIns.cameFrom(profile, waiting.id);
        if (!stored.ok) return failedBy(stored.problem);
        if (stored.value !== null) return signedIn(stored.value);
        if (end !== null) return signInAgain(ENDED[end], approval.method);
        if (signal.aborted) return stillWaits();

        let request: () => Promise<TokenAnswer>;
        if (approval.method === "device") {
          request = async () => pollDevice(provider, approval, clock);
        } else if (code === null) {
          const heard = await outlast(async () => hear(profile, waiting, approval, signal));
          if (!heard.ok) return failedBy(heard.problem);
          continue;
        } else {
          request = async () => redeemCode(provider, approval, code, clock);
        }

        if (dueInMs > 0) {
          await pause(Math.min(dueInMs, LONGEST_PAUSE_MS), signal);
          continue;
        }
        const asked = await outlast(async () =>
          askAndKeep(profile, waiting, request, secrets, signal),
        );
        if (!asked.ok) return failedBy(asked.problem);
      }
    },
  };
}
