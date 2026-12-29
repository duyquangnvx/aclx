import { waitingMethods } from "../definition/auth.ts";
import type { FrameworkCommand } from "../definition/framework-command.ts";
import { failedBy } from "../envelope/attempt.ts";
import { fail, type Failed } from "../envelope/fail.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { chosenProfile } from "../profiles/profiles.ts";
import { type End, type Ended, openSignIns } from "./sign-ins.ts";
import {
  type AuthScope,
  identified,
  type SignedIn,
  signedInSchema,
  targetOf,
  variableWins,
} from "./signing.ts";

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

function stillWaits(): Failed {
  const message = "The sign-in still waits for the user, so run the same command again";
  return fail("UNAVAILABLE", { message, cause: "timeout" });
}

/** `self auth finish`: waits until the person has approved, and stores what the server gives. */
export function finishCommand(scope: AuthScope): FrameworkCommand {
  const { cli, host } = scope;
  const signIns = openSignIns(cli, host);
  const obstacle = variableWins(scope);
  const [byItself, ...others] = waitingMethods(cli.auth.methods);

  const signInAgain = (problem: string, method = byItself): Failed => {
    const message = `${problem}. Start a new sign-in with the command in 'recovery', and show the user its link`;
    const input = others.some((other) => other === method) ? { method } : {};
    return fail("AUTH_REQUIRED", { message, command: suggestion(LOGIN, input) });
  };

  const signInAgainAfter = (ended: Ended, profile: string, server: string): Failed => {
    if (ended.why === "nothingWaits") {
      return signInAgain(`No sign-in was started for the Profile '${profile}'`);
    }
    if (ended.why === "serverChanged") {
      const problem = `The sign-in was started for ${String(ended.server)}, and the Profile '${profile}' is for ${server} since then`;
      return signInAgain(problem, ended.method);
    }
    if (ended.why === "serverChangedMeanwhile") {
      const problem = `The Profile '${profile}' was changed from ${server} to ${String(ended.server)} while this command waited`;
      return signInAgain(problem, ended.method);
    }
    return signInAgain(ENDED[ended.why], ended.method);
  };

  return {
    description: "Wait until the user has approved the sign-in that 'login' started, and store it",
    output: signedInSchema,
    execution: { effect: "write", idempotency: "natural" },
    errors: ["AMBIGUOUS", "NOT_FOUND", "USER_ACTION_REQUIRED", "AUTH_REQUIRED", "UNAVAILABLE"],
    profile: "stored",
    obstacle,
    sendsRequests: true,
    run: async (args): Promise<SignedIn | Failed> => {
      const { profile: choice, signal, report, secrets, outlast } = args;
      const profile = chosenProfile(choice);
      if (profile === null) return signInAgain("No sign-in was started, and there is no Profile");
      const target = await targetOf(scope, choice);
      if (!target.ok) return failedBy(target.problem);
      const { server, options } = target.value;
      const { clientSecret, identify } = options;
      if (clientSecret !== undefined) secrets.note(clientSecret);

      const finished = await signIns.finish({ profile, server, secrets, signal, outlast });
      if (!finished.ok) return failedBy(finished.problem);
      const { value: result } = finished;
      switch (result.kind) {
        case "signedIn": {
          const { signIn } = result;
          return identified({ profile, signIn, signIns, identify, signal, report });
        }
        case "ended":
          return signInAgainAfter(result, profile, String(server));
        case "waits":
          return stillWaits();
      }
    },
  };
}
