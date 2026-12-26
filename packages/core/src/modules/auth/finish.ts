import type { Secrets } from "../binding/secrets.ts";
import type { LoadedCommand, Outlast } from "../definition/define.ts";
import { fail, type Failed } from "../envelope/fail.ts";
import { suggestion } from "../envelope/suggestion.ts";
import type { Attempt } from "../settings/store.ts";
import { clockOf, pause } from "./clock.ts";
import { pollDevice } from "./device.ts";
import {
  type OAuthError,
  type ProviderProblem,
  rejected,
  type TokenAnswer,
  unavailable,
} from "./provider.ts";
import { openSignIns, type TurnProblem } from "./sign-ins.ts";
import {
  type AuthScope,
  failedBy,
  identified,
  NO_PROFILE,
  profileIn,
  type SignedIn,
  signedInSchema,
  targetOf,
  variableWins,
} from "./signing.ts";
import { type End, openWaiting, type Pace, type Waiting } from "./waiting.ts";

const LOGIN = "self auth login";

const asItIs: Outlast = async (work) => work();

const TIME_TO_SAVE_MS = 2000;
const LOOK_AGAIN_MS = 100;

const ENDED: Readonly<Record<End, string>> = {
  denied: "The user denied the sign-in",
  expired: "The time to approve the sign-in is over",
  unknown: "The server does not know the sign-in any more",
};

type Told = { readonly pace: Pace; readonly answer: End | "waits" | "approved" | ProviderProblem };

const TOLD_BY_ERROR: Readonly<Partial<Record<OAuthError, Told>>> = {
  authorization_pending: { pace: "same", answer: "waits" },
  slow_down: { pace: "slower", answer: "waits" },
  access_denied: { pace: "same", answer: "denied" },
  expired_token: { pace: "same", answer: "expired" },
  invalid_grant: { pace: "same", answer: "unknown" },
};

function told(answer: TokenAnswer, { provider }: Waiting): Told {
  switch (answer.kind) {
    case "granted":
      return { pace: "same", answer: "approved" };
    case "unanswered": {
      const pace = answer.cause === "timeout" ? "backOff" : "same";
      return { pace, answer: unavailable(provider.token, answer.cause) };
    }
    case "refused": {
      const known = answer.error === null ? undefined : TOLD_BY_ERROR[answer.error];
      return known ?? { pace: "same", answer: rejected(provider.token, answer) };
    }
  }
}

function signInAgain(problem: string): Failed {
  const message = `${problem}. Start a new sign-in with the command in 'recovery', and show the user its link`;
  return fail("AUTH_REQUIRED", { message, command: suggestion(LOGIN, {}) });
}

function stillWaits(): Failed {
  const message = "The sign-in still waits for the user, so run the same command again";
  return fail("UNAVAILABLE", { message, cause: "timeout" });
}

/** `self auth finish`: waits until the person has approved, and stores what the server gives. */
export function finishCommand(scope: AuthScope): LoadedCommand {
  const { cli, host } = scope;
  const clock = clockOf(host);
  const signIns = openSignIns(cli, host);
  const waitingSignIns = openWaiting(cli.name, host, clock);
  const refusal = variableWins(scope);

  const askAndKeep = async (
    profile: string,
    waiting: Waiting,
    secrets: Secrets | undefined,
    signal: AbortSignal,
  ): Promise<{ readonly pace: Pace; readonly answer: Attempt<Told["answer"], TurnProblem> }> => {
    const { id: from, provider, server, approval } = waiting;
    secrets?.note(approval.deviceCode);
    const taken = await signIns.turn(profile, signal);
    if (!taken.ok) return { pace: "same", answer: taken };
    using turn = taken.value;
    const writable = await turn.canKeep();
    if (!writable.ok) return { pace: "same", answer: writable };
    const now = await waitingSignIns.find(profile);
    if (now.ok && now.value?.waiting.id !== from) {
      return { pace: "same", answer: { ok: true, value: "waits" } };
    }
    const given = await pollDevice(provider, approval, clock);
    const { pace, answer } = told(given, waiting);
    if (given.kind !== "granted") return { pace, answer: { ok: true, value: answer } };
    const { access: token, refresh: refreshToken, lifetime } = given.tokens;
    secrets?.note(token);
    if (refreshToken !== null) secrets?.note(refreshToken);
    const grant = { from, refreshToken, lifetime, provider };
    const kept = await turn.keep({ server, token, account: null, grant });
    return { pace, answer: kept.ok ? { ok: true, value: answer } : kept };
  };

  const anotherSaves = async (
    profile: string,
    { id }: Waiting,
    signal: AbortSignal,
  ): Promise<boolean> => {
    const until = clock() + TIME_TO_SAVE_MS;
    while (clock() < until && !signal.aborted) {
      const stored = await signIns.cameFrom(profile, id);
      if (stored.ok && stored.value !== null) return true;
      await pause(LOOK_AGAIN_MS, signal);
    }
    return signal.aborted;
  };

  return {
    description: "Wait until the user has approved the sign-in that 'login' started, and store it",
    output: signedInSchema,
    execution: { effect: "write", idempotency: "natural" },
    errors: ["AMBIGUOUS", "NOT_FOUND", "USER_ACTION_REQUIRED", "AUTH_REQUIRED", "UNAVAILABLE"],
    profile: "stored",
    ...(refusal === null ? {} : { refusal }),
    run: async (args): Promise<SignedIn | Failed> => {
      const { profile: choice = NO_PROFILE, signal, report, secrets, outlast = asItIs } = args;
      const profile = profileIn(choice);
      if (profile === null) return signInAgain("No sign-in was started, and there is no Profile");
      const target = await targetOf(scope, choice);
      if (!target.ok) return failedBy(target.problem);
      const { server, options } = target.value;
      if (options.clientSecret !== undefined) secrets?.note(options.clientSecret);

      for (;;) {
        const found = await waitingSignIns.find(profile);
        if (!found.ok) return failedBy(found.problem);
        if (found.value === null) {
          return signInAgain(`No sign-in was started for the Profile '${profile}'`);
        }
        const { waiting, end } = found.value;
        if (waiting.server !== server) {
          const problem = `The sign-in was started for ${String(waiting.server)}, and the Profile '${profile}' is for ${String(server)} since then`;
          return signInAgain(problem);
        }
        const stored = await signIns.cameFrom(profile, waiting.id);
        if (!stored.ok) return failedBy(stored.problem);
        if (stored.value !== null) {
          const { identify } = options;
          const signIn = stored.value;
          return identified({ profile, signIn, signIns, identify, signal, report });
        }
        if (end !== null) return signInAgain(ENDED[end]);
        if (signal.aborted) return stillWaits();

        const asked = await outlast(async () =>
          waitingSignIns.inTurn(waiting, signal, async () =>
            askAndKeep(profile, waiting, secrets, signal),
          ),
        );
        if (!asked.ok) return failedBy(asked.problem);
        if (asked.value === null) continue;
        if (!asked.value.ok) return failedBy(asked.value.problem);
        const { value } = asked.value;
        if (typeof value === "object") return failedBy(value);
        if (value === "waits" || value === "approved") continue;
        if (value === "unknown" && (await anotherSaves(profile, waiting, signal))) continue;
        const ended = await waitingSignIns.end(waiting, value);
        if (!ended.ok) return failedBy(ended.problem);
      }
    },
  };
}
