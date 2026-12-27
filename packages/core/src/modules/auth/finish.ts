import type { Secrets } from "../binding/secrets.ts";
import { waitingMethods } from "../definition/auth.ts";
import type { LoadedCommand, Outlast } from "../definition/define.ts";
import { fail, type Failed } from "../envelope/fail.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { type Attempt, failed } from "../settings/store.ts";
import { type Browser, redeemCode } from "./browser.ts";
import { clockOf } from "./clock.ts";
import { pollDevice } from "./device.ts";
import { hearAnswer } from "./listener.ts";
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
import { type End, openWaiting, type Pace, secretsOf, type Waiting } from "./waiting.ts";

const LOGIN = "self auth login";

const asItIs: Outlast = async (work) => work();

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

type Told = { readonly pace: Pace; readonly answer: End | "waits" | "approved" | ProviderProblem };

type ToldBy = Readonly<Partial<Record<OAuthError, Told>>>;

const TOLD_BY_ERROR: Readonly<Record<Waiting["approval"]["method"], ToldBy>> = {
  browser: { invalid_grant: { pace: "same", answer: "unknown" } },
  device: {
    authorization_pending: { pace: "same", answer: "waits" },
    slow_down: { pace: "slower", answer: "waits" },
    access_denied: { pace: "same", answer: "denied" },
    expired_token: { pace: "same", answer: "expired" },
    invalid_grant: { pace: "same", answer: "unknown" },
  },
};

function told(answer: TokenAnswer, { provider, approval }: Waiting): Told {
  switch (answer.kind) {
    case "granted":
      return { pace: "same", answer: "approved" };
    case "unanswered": {
      const pace = answer.cause === "timeout" ? "backOff" : "same";
      return { pace, answer: unavailable(provider.token, answer.cause) };
    }
    case "refused": {
      const known =
        answer.error === null ? undefined : TOLD_BY_ERROR[approval.method][answer.error];
      return known ?? { pace: "same", answer: rejected(provider.token, answer) };
    }
  }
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
  const [byItself, ...others] = waitingMethods(cli.auth.methods);

  const signInAgain = (problem: string, method = byItself): Failed => {
    const message = `${problem}. Start a new sign-in with the command in 'recovery', and show the user its link`;
    const input = others.some((other) => other === method) ? { method } : {};
    return fail("AUTH_REQUIRED", { message, command: suggestion(LOGIN, input) });
  };

  const mayStillCome = async (profile: string, { id }: Waiting): Promise<boolean> => {
    const found = await waitingSignIns.find(profile);
    if (!found.ok || found.value === null) return false;
    const { waiting, code, end } = found.value;
    return waiting.id === id && code === null && end === null;
  };

  const canKeep = async (
    profile: string,
    signal: AbortSignal,
  ): Promise<Attempt<null, TurnProblem>> => {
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
  ): Promise<Attempt<null, ProviderProblem>> => {
    const writable = await canKeep(profile, signal);
    if (!writable.ok) return writable;
    return hearAnswer(approval, {
      cliName: cli.name,
      signal,
      goesOn: async () => mayStillCome(profile, waiting),
      keep: async (answer) => {
        if (typeof answer === "string") return waitingSignIns.end(waiting, answer);
        if ("code" in answer) return waitingSignIns.approve(waiting, answer.code);
        const ended = await waitingSignIns.end(waiting, "refused");
        return ended.ok ? failed(answer.refused) : ended;
      },
    });
  };

  const askAndKeep = async (
    profile: string,
    waiting: Waiting,
    ask: () => Promise<TokenAnswer>,
    secrets: Secrets | undefined,
    signal: AbortSignal,
  ): Promise<{ readonly pace: Pace; readonly answer: Attempt<Told["answer"], TurnProblem> }> => {
    const { id: from, provider, server } = waiting;
    const taken = await signIns.turn(profile, signal);
    if (!taken.ok) return { pace: "same", answer: taken };
    using turn = taken.value;
    const writable = await turn.canKeep();
    if (!writable.ok) return { pace: "same", answer: writable };
    const now = await waitingSignIns.find(profile);
    const stored = await signIns.cameFrom(profile, from);
    if ((now.ok && now.value?.waiting.id !== from) || (stored.ok && stored.value !== null)) {
      return { pace: "same", answer: { ok: true, value: "waits" } };
    }
    const given = await ask();
    const { pace, answer } = told(given, waiting);
    if (given.kind !== "granted") return { pace, answer: { ok: true, value: answer } };
    const { access: token, refresh: refreshToken, lifetime } = given.tokens;
    secrets?.note(token);
    if (refreshToken !== null) secrets?.note(refreshToken);
    const grant = { from, refreshToken, lifetime, provider };
    const kept = await turn.keep({ server, token, account: null, grant });
    return { pace, answer: kept.ok ? { ok: true, value: answer } : kept };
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
        const { waiting, code, end } = found.value;
        const { provider, approval } = waiting;
        for (const secret of [...secretsOf(approval), code]) secrets?.note(secret);
        if (waiting.server !== server) {
          const problem = `The sign-in was started for ${String(waiting.server)}, and the Profile '${profile}' is for ${String(server)} since then`;
          return signInAgain(problem, approval.method);
        }
        const stored = await signIns.cameFrom(profile, waiting.id);
        if (!stored.ok) return failedBy(stored.problem);
        if (stored.value !== null) {
          const { identify } = options;
          const signIn = stored.value;
          return identified({ profile, signIn, signIns, identify, signal, report });
        }
        if (end !== null) return signInAgain(ENDED[end], approval.method);
        if (signal.aborted) return stillWaits();

        let ask: () => Promise<TokenAnswer>;
        if (approval.method === "device") {
          ask = async () => pollDevice(provider, approval, clock);
        } else if (code === null) {
          const heard = await outlast(async () => hear(profile, waiting, approval, signal));
          if (!heard.ok) return failedBy(heard.problem);
          continue;
        } else {
          ask = async () => redeemCode(provider, approval, code, clock);
        }

        const asked = await outlast(async () =>
          waitingSignIns.inTurn(waiting, signal, async () =>
            askAndKeep(profile, waiting, ask, secrets, signal),
          ),
        );
        if (!asked.ok) return failedBy(asked.problem);
        if (asked.value === null) continue;
        if (!asked.value.ok) return failedBy(asked.value.problem);
        const { value } = asked.value;
        if (typeof value === "object") return failedBy(value);
        if (value === "waits" || value === "approved") continue;
        const ended = await waitingSignIns.end(waiting, value);
        if (!ended.ok) return failedBy(ended.problem);
      }
    },
  };
}
