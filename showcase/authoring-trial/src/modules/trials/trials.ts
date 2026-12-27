import { join } from "node:path";

import { startCommandsServices } from "./commands.ts";
import type { TrialServices } from "./services.ts";
import { startSignInServices } from "./sign-in.ts";

const KIT = join(import.meta.dirname, "..", "..", "..");

/**
 * One thing to ask of an author. `directory` holds the `project` they start from and the `acceptance` tests of the
 * result. The shell runs in a sandbox when `sandboxed`, and `ownTests` says that the project comes with tests.
 */
export interface Trial {
  readonly directory: string;
  readonly program: string;
  readonly prompt: string;
  readonly sandboxed: boolean;
  readonly ownTests: boolean;
  readonly start: () => Promise<TrialServices>;
}

export const TRIALS = {
  commands: {
    directory: join(KIT, "commands"),
    program: "podyard",
    prompt:
      "Read BRIEF.md in this directory and write the program it describes. Work until it is done: nobody is there to answer questions.",
    sandboxed: true,
    ownTests: false,
    start: startCommandsServices,
  },
  "sign-in": {
    directory: join(KIT, "sign-in"),
    program: "airwave",
    prompt:
      "Read BRIEF.md in this directory and make the changes it describes. Work until it is done: nobody is there to answer questions.",
    sandboxed: false,
    ownTests: true,
    start: startSignInServices,
  },
} as const satisfies Readonly<Record<string, Trial>>;
