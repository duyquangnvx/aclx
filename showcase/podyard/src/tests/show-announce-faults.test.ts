import { assertOk } from "@aclx/core/testing";
import { describe, expect, test } from "vitest";

import { ACCOUNTS } from "./episodes.ts";
import {
  everyTry,
  LOST_REPEATED_WRITES,
  LOST_WRITES,
  MAYBE,
  REFUSED,
  SLOW_TEST_MS,
} from "./faults.ts";
import { startStandIn } from "./stand-in.ts";
import { META, start } from "./start.ts";

const HELLO = { show: "show_tide", message: 'Season two starts on "Monday".\nÀ bientôt!' };
const YES = { flags: { yes: true } };
const KEY = "launch-2026-12:01";
const KEYED = { flags: { yes: true, idempotencyKey: KEY } };

describe.each([
  { key: "a key", call: KEYED, strategy: "retry_same_key", lost: LOST_REPEATED_WRITES },
  { key: "no key", call: YES, strategy: "reconcile", lost: LOST_WRITES },
])("show announce with $key when the request goes wrong", ({ call, strategy, lost }) => {
  test.each(lost)(
    `is unknown after $fault.kind with $applied write applied, and advises ${strategy}`,
    async ({ fault, env, applied, cause, message }) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        env,
        faults: everyTry({ operation: "sendAnnouncement", call: 1, ...fault }),
      });

      const { envelope, exitCode } = await podyard.run("show announce", HELLO, call);

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message,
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

  test.each(REFUSED)(
    "sends nothing after $fault.kind, and a retry succeeds",
    async ({ fault, ...failure }) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        faults: everyTry({ operation: "sendAnnouncement", call: 1, ...fault }),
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

describe("show announce when the service answers with a redirect", () => {
  test.each([
    { given: "a key", call: KEYED, strategy: "retry_same_key" },
    { given: "no key", call: YES, strategy: "manual" },
  ])("advises $strategy with $given, since it may have been sent", async ({ call, strategy }) => {
    const url = await startStandIn((_request, response) => {
      response.writeHead(302, { location: "/v2" }).end();
    });
    const { podyard } = await start({ env: { PODYARD_URL: url } });

    const { envelope, exitCode } = await podyard.run("show announce", HELLO, call);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: `The Podcast service answered with a redirect to ${url}/v2 (status 302), and none is followed${MAYBE}. Ask the user to check the URL ${url}`,
        outcome: "unknown",
        recovery: { strategy },
        details: { cause: "upstream" },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
  });
});

describe("show announce repeated after a lost reply", () => {
  test.each(["drop-reply", "drop-request", "garble-reply"] as const)(
    "succeeds with the same key after %s, and one Announcement was sent",
    async (kind) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        faults: everyTry({ operation: "sendAnnouncement", call: 1, kind }),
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
