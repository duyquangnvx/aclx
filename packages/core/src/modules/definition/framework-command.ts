import { z } from "zod";

import type { Secrets } from "../binding/secrets.ts";
import type { Warning } from "../envelope/envelope.ts";
import type { Obstacle } from "../envelope/obstacle.ts";
import type { Choice } from "../settings/profiles.ts";
import { type LoadedCommand, loadedCommand } from "./define.ts";

/** Does the work and keeps the process alive until it is over, also when the Run is stopped meanwhile. Rejects without starting it once the Run is stopped or over. */
export type Outlast = <T>(work: () => Promise<T>) => Promise<T>;

const PROFILE_USES = ["argument", "stored", "shown", "unused"] as const;

/**
 * What a command under `self` does with the Profile of the Run: it takes the name of one as its `argument`, acts on what
 * that Profile has `stored`, whatever token is in the environment, has it `shown`, also when nothing decides it, or
 * leaves it `unused`.
 */
export type ProfileUse = (typeof PROFILE_USES)[number];

/** What only the handler of a command under `self` gets from the Run. */
export type FrameworkGiven = {
  readonly profile: Choice;
  readonly report: (warning: Warning) => void;
  readonly secrets: Secrets;
  readonly outlast: Outlast;
};

/** A command under `self`. `obstacle` ends the Run before the input is read, and is null when nothing stands in its way. One that sends no requests runs also when the proxy of the environment cannot be used. */
export type FrameworkCommand = Omit<LoadedCommand, "auth" | "run"> & {
  readonly profile: ProfileUse;
  readonly obstacle: Obstacle | null;
  readonly sendsRequests: boolean;
  run(args: Parameters<LoadedCommand["run"]>[0] & FrameworkGiven): unknown;
};

/** A command under `self` that sends no requests, and whose handler needs no more from the Run than the handler of an app's command. */
export function plainCommand(command: LoadedCommand, profile: ProfileUse): FrameworkCommand {
  return {
    ...command,
    profile,
    obstacle: null,
    sendsRequests: false,
    run: (args) => command.run(args),
  };
}

const ownPartsSchema = () =>
  z.looseObject({
    profile: z.enum(PROFILE_USES),
    obstacle: z.custom<Obstacle | null>((value) => typeof value === "object"),
    sendsRequests: z.boolean(),
  });

function isFrameworkCommand(command: LoadedCommand): command is LoadedCommand & FrameworkCommand {
  return ownPartsSchema().safeParse(command).success;
}

/** Takes the default export of a module under `self` as a command, or throws when it is none. */
export function frameworkCommand(path: string, exported: unknown): FrameworkCommand {
  const command = loadedCommand(path, exported);
  if (!isFrameworkCommand(command)) {
    throw new TypeError(`Expected '${path}' to say what it does with the Profile`);
  }
  return command;
}

/** The command as the pipeline runs any other, with what the Run gives to its handler. */
export function withGiven(command: FrameworkCommand, given: FrameworkGiven): LoadedCommand {
  return { ...command, run: (args) => command.run({ ...args, ...given }) };
}
