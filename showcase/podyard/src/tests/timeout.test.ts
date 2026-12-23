import { setImmediate as turn } from "node:timers/promises";

import { assertFail } from "@aclx/core/testing";
import { expect, onTestFinished, test, vi } from "vitest";

import { start } from "./start.ts";

test("a request waits 25 seconds for its reply by default", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  const { service, podyard } = await start({
    faults: [
      { operation: "createShow", call: 1, kind: "hold-reply", holdMs: 60_000, apply: "before" },
    ],
  });
  let settled = false;
  const running = podyard
    .run("show create", { title: "Night Trains", description: "Sleeper cars" })
    .finally(() => {
      settled = true;
    });
  while (service.writes().length === 0) await turn();

  await vi.advanceTimersByTimeAsync(24_999);
  await turn();
  expect(settled).toBe(false);

  await vi.advanceTimersByTimeAsync(1);
  const result = await running;
  assertFail(result, "UNAVAILABLE");
  expect(result.envelope.error.details).toEqual({ cause: "timeout" });
});
