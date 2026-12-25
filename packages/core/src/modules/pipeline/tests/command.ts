import { z } from "zod";

import type { Cli } from "../../../index.ts";
import type { LoadedCommand } from "../../definition/define.ts";

export const READ = { effect: "read" } as const;
export const WRITE = { effect: "write", idempotency: "none" } as const;
export const DESTRUCTIVE = { effect: "destructive", idempotency: "none" } as const;
export const done = z.object({ done: z.boolean() });

export function commandOf(
  run: LoadedCommand["run"],
  rest: Partial<LoadedCommand> = {},
): LoadedCommand {
  return { description: "Work", output: done, execution: READ, errors: [], run, ...rest };
}

export function cliWith(command: LoadedCommand, rest: Partial<Cli> = {}): Cli {
  return {
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
    ...rest,
  };
}

export function disposing(dispose: () => Promise<void>): Partial<Cli> {
  return {
    deps: { load: async () => ({ default: () => ({ [Symbol.asyncDispose]: dispose }) }) },
  };
}
