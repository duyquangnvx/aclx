import { EventEmitter } from "node:events";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

import type { HostView } from "../../../../index.ts";

const FAILS_AFTER_MS = 50;
const DISPOSED_AFTER_MS = 200;

type View = HostView & { readonly token?: () => Promise<string> };

export default function createDeps({ env, token }: View) {
  if (env["FIXTURE_FACTORY"] === "leaves an error") {
    void Promise.reject(new Error("the pool could not connect"));
  }
  return {
    greeting: "hello",
    url: env["FIXTURE_URL"],
    token,
    [Symbol.asyncDispose]: async (): Promise<void> => {
      if (env["FIXTURE_DISPOSAL"] === "is announced") process.stderr.write("disposed\n");
      if (env["FIXTURE_DISPOSAL"] !== "leaves an error") return;
      setTimeout(() => new EventEmitter().emit("error", new Error("pool closed")), FAILS_AFTER_MS);
      await sleep(DISPOSED_AFTER_MS);
    },
  };
}
