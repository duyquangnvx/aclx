import { describe, expect, test } from "vitest";

import { DEFAULT_TIMEOUT_MS } from "../settings.ts";
import { createServiceWriter } from "../modules/service-client/service-client.ts";
import { createService } from "../service.ts";
import { arrival, HOLD_MS, MAYBE, READ_STOPPED, STOPPED } from "./faults.ts";
import { META, start, TOKEN } from "./start.ts";

type Interrupt = (by: "SIGINT" | "SIGTERM") => void;

const NIGHT_TRAINS = { title: "Night Trains", description: "Sleeper cars" };

const APPLIED_LATE_MS = 1000;

describe("show create, interrupted while its reply is held", () => {
  test.each([
    { apply: "before", holdMs: HOLD_MS, appliedByThen: 1 },
    { apply: "after", holdMs: APPLIED_LATE_MS, appliedByThen: 0 },
  ] as const)(
    "is unknown and suggests to look the Show up, with the write applied $apply the hold",
    async ({ apply, holdMs, appliedByThen }) => {
      const { service, podyard } = await start({
        faults: [{ operation: "createShow", call: 1, kind: "hold-reply", holdMs, apply }],
      });
      const { promise: interrupt, resolve: interrupts } = Promise.withResolvers<Interrupt>();
      const arrived = arrival("POST", "/shows");

      const running = podyard.run("show create", NIGHT_TRAINS, { interrupts });
      await arrived;
      await expect.poll(() => service.writes()).toHaveLength(appliedByThen);
      (await interrupt)("SIGINT");
      const { envelope, exitCode } = await running;

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "CANCELLED",
          message: `SIGINT interrupted the Run. The Show "Night Trains" may or may not have been created. Look it up; createdAt tells it from an older one with the same title. If it is not there, wait and look again, since a slow request can still arrive, before you create it again. ${STOPPED}${MAYBE}`,
          outcome: "unknown",
          recovery: {
            strategy: "reconcile",
            command: "podyard show get 'Night Trains'",
            argv: ["podyard", "show", "get", "Night Trains"],
          },
          details: { signal: "SIGINT" },
        },
        meta: META,
      });
      expect(exitCode).toBe(130);
      await expect
        .poll(() => service.writes().map(({ content }) => content), { timeout: 5000 })
        .toEqual([NIGHT_TRAINS]);
    },
  );
});

test("a read that is interrupted while its reply is held is not applied", async () => {
  const { podyard } = await start({
    faults: [
      { operation: "getShow", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
    ],
  });
  const { promise: interrupt, resolve: interrupts } = Promise.withResolvers<Interrupt>();
  const arrived = arrival("GET", "/shows/show_tide");

  const running = podyard.run("show get", { show: "show_tide" }, { interrupts });
  await arrived;
  (await interrupt)("SIGINT");
  const { envelope, exitCode } = await running;

  expect(envelope).toEqual({
    ok: false,
    error: {
      code: "CANCELLED",
      message: `SIGINT interrupted the Run. ${READ_STOPPED}`,
      outcome: "not_applied",
      recovery: { strategy: "none" },
      details: { signal: "SIGINT" },
    },
    meta: META,
  });
  expect(exitCode).toBe(130);
});

test("the limit of a single request stays UNAVAILABLE when --timeout allows more", async () => {
  const { podyard } = await start({
    env: { PODYARD_TIMEOUT_MS: "300" },
    faults: [
      { operation: "getShow", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
    ],
  });

  const { envelope, exitCode } = await podyard.run(
    "show get",
    { show: "show_tide" },
    { flags: { timeout: "1h" } },
  );

  expect(envelope).toEqual({
    ok: false,
    error: {
      code: "UNAVAILABLE",
      message: "The Podcast service did not reply within 300 ms",
      outcome: "not_applied",
      recovery: { strategy: "retry" },
      details: { cause: "timeout" },
    },
    meta: META,
  });
  expect(exitCode).toBe(4);
});

test("a write that the Interrupt comes before is not sent, and is not applied", async () => {
  const { service, podyard } = await start();
  const { promise: interrupt, resolve: interrupts } = Promise.withResolvers<Interrupt>();

  const { envelope, exitCode } = await podyard.run("show create", NIGHT_TRAINS, {
    interrupts,
    deps: ({ signal }) => {
      const client = createServiceWriter({
        url: service.url,
        token: async () => TOKEN,
        timeoutMs: DEFAULT_TIMEOUT_MS,
        signal,
      });
      return {
        service: createService({
          url: service.url,
          token: async () => TOKEN,
          timeoutMs: DEFAULT_TIMEOUT_MS,
          signal,
        }),
        writer: {
          write: async (request) => {
            (await interrupt)("SIGTERM");
            return client.write(request);
          },
        },
      };
    },
  });

  expect(envelope).toEqual({
    ok: false,
    error: {
      code: "CANCELLED",
      message:
        "SIGTERM interrupted the Run. podyard stopped before it sent the request to the Podcast service",
      outcome: "not_applied",
      recovery: { strategy: "none" },
      details: { signal: "SIGTERM" },
    },
    meta: META,
  });
  expect(exitCode).toBe(143);
  expect(service.writes()).toEqual([]);
});
