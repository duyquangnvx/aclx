import { z } from "zod";

import type { Cli } from "../../../index.ts";
import type { LoadedCommand } from "../../definition/define.ts";
import type { Interrupt } from "../../host/host.ts";

export type Send = (signal: Interrupt) => void;

export function terminal() {
  let deliver: Send | undefined;
  return {
    interrupts: (send: Send) => {
      deliver = send;
    },
    send: (signal: Interrupt) => {
      if (deliver === undefined) throw new Error("Expected a Run that listens for Interrupts");
      deliver(signal);
    },
  };
}

export const READ = { effect: "read" } as const;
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

export const WRITE = { effect: "write", idempotency: "none" } as const;
export const DESTRUCTIVE = { effect: "destructive", idempotency: "none" } as const;

export function interruptedDuring(work: (send: Send) => unknown) {
  const { interrupts, send } = terminal();
  return { interrupts, stage: () => work(send) };
}
