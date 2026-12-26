import { EventEmitter, once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

import { z } from "zod";

import { defineCommand, fail } from "../../../../../index.ts";

const FAILS_AFTER_MS = 50;
const WAITED_FOR_MS = 200;
const KEEP_ALIVE_MS = 1000;
const AFTER_THE_ENVELOPE_MS = 300;

async function failing(name: string): Promise<never> {
  await sleep(FAILS_AFTER_MS);
  throw new Error(`${name} failed`);
}

async function neverSettled(): Promise<never> {
  setInterval(() => {}, KEEP_ALIVE_MS);
  return new Promise<never>(() => {});
}

const HANDLERS = {
  pair: async () => {
    const first = sleep(WAITED_FOR_MS);
    const second = failing("the second request");
    await first;
    await second;
  },
  event: async () => {
    setTimeout(() => new EventEmitter().emit("error", new Error("no listener")), FAILS_AFTER_MS);
    await neverSettled();
  },
  timer: async () => {
    setTimeout(() => {
      throw new Error("thrown by a timer");
    }, FAILS_AFTER_MS);
    await neverSettled();
  },
  chain: async () => {
    setInterval(() => {}, KEEP_ALIVE_MS);
    await new Promise<void>((resolve) => {
      void failing("the request").then(resolve);
    });
  },
  "forgotten-write": async () => {
    setInterval(() => {}, KEEP_ALIVE_MS);
    void failing("the write");
    await sleep(WAITED_FOR_MS);
  },
  "failed-already": async () => {
    void Promise.reject(new Error("failed before the handler returned"));
  },
  "failed-before-refusal": async () => {
    void Promise.reject(new Error("failed before the handler returned"));
    return fail("CONFLICT", { message: "the order is closed" });
  },
  "half-done": async (signal: AbortSignal) => {
    void failing("a request nobody waits for");
    await once(signal, "abort");
    return fail("CONFLICT", { outcome: "partial", message: "2 of 3 orders are saved" });
  },
  nothing: async () => {},
  later: async () => {
    setInterval(() => {}, KEEP_ALIVE_MS);
    setTimeout(() => {
      throw new Error("thrown after the Envelope");
    }, AFTER_THE_ENVELOPE_MS);
  },
} satisfies Record<string, (signal: AbortSignal) => Promise<unknown>>;

export const input = {
  how: z.enum([
    "pair",
    "event",
    "timer",
    "chain",
    "forgotten-write",
    "failed-already",
    "failed-before-refusal",
    "half-done",
    "nothing",
    "later",
  ]),
};

export default defineCommand({
  input,
  description: "Raise an error that nobody handles",
  output: z.null(),
  execution: { effect: "write", idempotency: "none" },
  cli: { positional: ["how"] },
  errors: ["CONFLICT"],
  run: async ({ input: { how }, signal }) => (await HANDLERS[how](signal)) ?? null,
});
