import { z } from "zod";

import type { FrameworkCommand } from "../definition/framework-command.ts";
import { failedBy } from "../envelope/attempt.ts";
import type { Failed } from "../envelope/fail.ts";
import { chosenProfile } from "../settings/profiles.ts";
import { finishCommand } from "./finish.ts";
import { loginCommand } from "./login.ts";
import { openSignIns } from "./sign-ins.ts";
import { type AuthScope } from "./signing.ts";

export type AuthCommandName = "login" | "finish" | "logout";

const signedOut = z.object({ profile: z.string().nullable(), removed: z.boolean() });

function logoutCommand({ cli, host }: AuthScope): FrameworkCommand {
  const signIns = openSignIns(cli, host);
  return {
    description: "End the sign-in of the Profile, and keep the Profile",
    output: signedOut,
    execution: { effect: "destructive", idempotency: "natural" },
    errors: ["AMBIGUOUS", "NOT_FOUND", "USER_ACTION_REQUIRED", "UNAVAILABLE"],
    profile: "stored",
    refusal: null,
    run: async ({
      profile: choice,
      signal,
      report,
    }): Promise<z.output<typeof signedOut> | Failed> => {
      const profile = chosenProfile(choice);
      if (profile === null) return { profile, removed: false };
      const taken = await signIns.turn(profile, signal);
      if (!taken.ok) return failedBy(taken.problem);
      using turn = taken.value;
      const forgotten = await turn.forget(signal);
      if (!forgotten.ok) return failedBy(forgotten.problem);
      const { removed, warning } = forgotten.value;
      if (warning !== null) report(warning);
      return { profile, removed };
    },
  };
}

/** One of the framework's `self auth` commands, bound to the CLI and Host it serves. */
export function authCommand(name: AuthCommandName, scope: AuthScope): FrameworkCommand {
  switch (name) {
    case "login":
      return loginCommand(scope);
    case "finish":
      return finishCommand(scope);
    case "logout":
      return logoutCommand(scope);
  }
}
