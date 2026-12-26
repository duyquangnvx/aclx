import { z } from "zod";

import type { LoadedCommand } from "../definition/define.ts";
import type { Failed } from "../envelope/fail.ts";
import { finishCommand } from "./finish.ts";
import { loginCommand } from "./login.ts";
import { openSignIns } from "./sign-ins.ts";
import { type AuthScope, failedBy, NO_PROFILE, profileIn } from "./signing.ts";

export type AuthCommandName = "login" | "finish" | "logout";

const signedOut = z.object({ profile: z.string().nullable(), removed: z.boolean() });

function logoutCommand({ cli, host }: AuthScope): LoadedCommand {
  const signIns = openSignIns(cli, host);
  return {
    description: "End the sign-in of the Profile, and keep the Profile",
    output: signedOut,
    execution: { effect: "destructive", idempotency: "natural" },
    errors: ["AMBIGUOUS", "NOT_FOUND", "USER_ACTION_REQUIRED", "UNAVAILABLE"],
    profile: "stored",
    run: async ({
      profile: choice = NO_PROFILE,
      signal,
      report,
    }): Promise<z.output<typeof signedOut> | Failed> => {
      const profile = profileIn(choice);
      if (profile === null) return { profile, removed: false };
      const taken = await signIns.turn(profile, signal);
      if (!taken.ok) return failedBy(taken.problem);
      using turn = taken.value;
      const forgotten = await turn.forget(signal);
      if (!forgotten.ok) return failedBy(forgotten.problem);
      const { removed, warning } = forgotten.value;
      if (warning !== null) report?.(warning);
      return { profile, removed };
    },
  };
}

/** One of the framework's `self auth` commands, bound to the CLI and Host it serves. */
export function authCommand(name: AuthCommandName, scope: AuthScope): LoadedCommand {
  switch (name) {
    case "login":
      return loginCommand(scope);
    case "finish":
      return finishCommand(scope);
    case "logout":
      return logoutCommand(scope);
  }
}
