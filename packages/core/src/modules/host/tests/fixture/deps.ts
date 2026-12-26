import { EventEmitter } from "node:events";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

import type { HostView } from "../../../../index.ts";

const FAILS_AFTER_MS = 50;
const DISPOSED_AFTER_MS = 200;

export default function createDeps({ env }: HostView) {
  if (env["FIXTURE_FACTORY"] === "leaves an error") {
    void Promise.reject(new Error("the pool could not connect"));
  }
  return {
    greeting: "hello",
    [Symbol.asyncDispose]: async (): Promise<void> => {
      if (env["FIXTURE_DISPOSAL"] === "is announced") process.stderr.write("disposed\n");
      if (env["FIXTURE_DISPOSAL"] !== "leaves an error") return;
      setTimeout(() => new EventEmitter().emit("error", new Error("pool closed")), FAILS_AFTER_MS);
      await sleep(DISPOSED_AFTER_MS);
    },
  };
}
