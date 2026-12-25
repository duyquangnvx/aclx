import { once } from "node:events";
import process from "node:process";
import { addAbortSignal, Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { inspect } from "node:util";

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

const LONG_AFTER_THE_RUN_MS = 600_000;
const WITHIN_THE_GRACE_PERIOD_MS = 100;
const AFTER_THE_ENVELOPE_MS = 300;

function throwUnrelated(): never {
  throw new Error("unrelated to the stop");
}

async function wait(name: string, signal: AbortSignal): Promise<void> {
  try {
    await sleep(LONG_AFTER_THE_RUN_MS, undefined, { signal });
  } catch (cause) {
    throw new Error(`${name} was cut off`, { cause });
  }
}

const HANDLERS = {
  floating: async (signal: AbortSignal) => {
    const awaitedLate = wait("the only one", signal);
    await once(signal, "abort");
    await sleep(WITHIN_THE_GRACE_PERIOD_MS);
    await awaitedLate;
  },
  pair: async (signal: AbortSignal) => {
    const first = wait("the first", signal);
    const second = wait("the second", signal);
    await first;
    await second;
  },
  event: async (signal: AbortSignal) => {
    addAbortSignal(signal, new Readable({ read: () => {} }));
    await wait("the only one", signal);
  },
  timer: async (signal: AbortSignal) => {
    await once(signal, "abort");
    setTimeout(throwUnrelated);
    await sleep(WITHIN_THE_GRACE_PERIOD_MS);
    signal.throwIfAborted();
  },
  listener: async (signal: AbortSignal) => {
    signal.addEventListener("abort", throwUnrelated);
    await wait("the only one", signal);
  },
  exit: async (signal: AbortSignal) => {
    process.on("exit", throwUnrelated);
    await wait("the only one", signal);
  },
  "exit-of-endless": async () => {
    process.on("exit", throwUnrelated);
    setInterval(() => {}, LONG_AFTER_THE_RUN_MS);
    await new Promise<never>(() => {});
  },
  unprintable: async (signal: AbortSignal) => {
    await once(signal, "abort");
    throw Object.assign(new Error("never printed"), { [inspect.custom]: throwUnrelated });
  },
  "after-success": async (signal: AbortSignal) => {
    await once(signal, "abort");
    setTimeout(throwUnrelated, AFTER_THE_ENVELOPE_MS);
  },
} satisfies Record<string, (signal: AbortSignal) => Promise<void>>;

export const input = {
  how: z.enum([
    "floating",
    "pair",
    "event",
    "timer",
    "listener",
    "exit",
    "exit-of-endless",
    "unprintable",
    "after-success",
  ]),
};

export default defineCommand({
  input,
  description: "Say on stdout that it started, then leave an error that nobody handles",
  output: z.null(),
  execution: { effect: "write", idempotency: "natural" },
  cli: { positional: ["how"] },
  run: async ({ input: { how }, signal }) => {
    process.stdout.write("started\n");
    await HANDLERS[how](signal);
    return null;
  },
});
