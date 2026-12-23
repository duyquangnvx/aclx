import { assertOk } from "@aclx/core/testing";
import { describe, expect, test } from "vitest";

import { ACCOUNTS } from "./episodes.ts";
import { META, start } from "./start.ts";

const TIMEOUT_MS = 2000;
const HOLD_MS = 60_000;
const SLOW_TEST_MS = 15_000;

const CLOSED = "The connection to the Podcast service closed before its reply arrived";
const SILENT = "The Podcast service did not reply within 2000 ms";
const MAYBE = ", so the request may or may not have been carried out";

const HELLO = { show: "show_tide", message: 'Season two starts on "Monday".\nÀ bientôt!' };
const YES = { flags: { yes: true } };
const KEY = "launch-2026-12:01";
const KEYED = { flags: { yes: true, idempotencyKey: KEY } };

const LOST = [
  { fault: { kind: "drop-reply" }, applied: 1, cause: "network", message: CLOSED },
  { fault: { kind: "drop-request" }, applied: 0, cause: "network", message: CLOSED },
  {
    fault: { kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
    applied: 1,
    cause: "timeout",
    message: SILENT,
  },
  {
    fault: { kind: "hold-reply", holdMs: HOLD_MS, apply: "after" },
    applied: 0,
    cause: "timeout",
    message: SILENT,
  },
] as const;

describe.each([
  { key: "a key", call: KEYED, strategy: "retry_same_key" },
  { key: "no key", call: YES, strategy: "reconcile" },
])("show announce with $key when the request goes wrong", ({ call, strategy }) => {
  test.each(LOST)(
    `is unknown after $fault.kind with $applied write applied, and advises ${strategy}`,
    async ({ fault, applied, cause, message }) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        env: { PODYARD_TIMEOUT_MS: String(TIMEOUT_MS) },
        faults: [{ operation: "sendAnnouncement", call: 1, ...fault }],
      });

      const { envelope, exitCode } = await podyard.run("show announce", HELLO, call);

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: `${message}${MAYBE}`,
          outcome: "unknown",
          recovery: { strategy },
          details: { cause },
        },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toHaveLength(applied);
    },
    SLOW_TEST_MS,
  );

  test("fails as INTERNAL and unknown when it cannot read the reply", async () => {
    const { service, podyard } = await start({
      accounts: ACCOUNTS,
      faults: [{ operation: "sendAnnouncement", call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("show announce", HELLO, call);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in show announce",
        outcome: "unknown",
        recovery: { strategy },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
    expect(service.writes()).toHaveLength(1);
  });

  test.each([
    {
      fault: { kind: "be-unavailable" },
      code: "UNAVAILABLE",
      message: "The Podcast service cannot answer now and did not carry the request out",
      details: { cause: "upstream" },
    },
    {
      fault: { kind: "limit-rate", retryAfterSeconds: 7 },
      code: "RATE_LIMITED",
      message: "The Podcast service is limiting requests and did not carry this one out",
      details: { retryAfterMs: 7000 },
    },
  ] as const)(
    "sends nothing after $fault.kind, and a retry succeeds",
    async ({ fault, ...failure }) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        faults: [{ operation: "sendAnnouncement", call: 1, ...fault }],
      });

      const { envelope, exitCode } = await podyard.run("show announce", HELLO, call);
      const writesWhenRefused = service.writes();
      const retried = await podyard.run("show announce", HELLO, call);

      expect(envelope).toEqual({
        ok: false,
        error: { ...failure, outcome: "not_applied", recovery: { strategy: "retry" } },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(writesWhenRefused).toEqual([]);
      expect(retried.exitCode).toBe(0);
      expect(service.writes()).toHaveLength(1);
    },
  );
});

describe("show announce repeated after a lost reply", () => {
  test.each(["drop-reply", "drop-request", "garble-reply"] as const)(
    "succeeds with the same key after %s, and one Announcement was sent",
    async (kind) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        faults: [{ operation: "sendAnnouncement", call: 1, kind }],
      });
      const lost = await podyard.run("show announce", HELLO, KEYED);

      const repeated = await podyard.run("show announce", HELLO, KEYED);

      expect(lost.envelope).toMatchObject({ ok: false, error: { outcome: "unknown" } });
      expect(repeated.envelope).toEqual({
        ok: true,
        data: { id: service.writes()[0]?.id, recipientCount: 1200 },
        meta: META,
      });
      expect(service.writes()).toHaveLength(1);
      expect(service.duplicates()).toEqual([]);
    },
  );

  test("sends a second one without a key", async () => {
    const { service, podyard } = await start({
      accounts: ACCOUNTS,
      faults: [{ operation: "sendAnnouncement", call: 1, kind: "drop-reply" }],
    });
    await podyard.run("show announce", HELLO, YES);

    const repeated = await podyard.run("show announce", HELLO, YES);

    assertOk(repeated);
    expect(service.duplicates()).toHaveLength(1);
  });
});
