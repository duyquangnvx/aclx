import { describe, expect, test, vi } from "vitest";

import {
  announce,
  announceAndHangUp,
  announcementIn,
  CLEO,
  NEW_SEASON,
  startWithFollowers,
} from "./announcements-client.ts";
import { ANA, BEN, problemIn } from "./client.ts";

const KEY = '"8e03978e-40d5-43e8-bc93-6894a57f9324"';
const HOLD_MS = 300;
const LONG_HOLD_MS = 60_000;
const SETTLED_WITHIN = { timeout: 4000 };

describe("an Announcement repeated with its key", () => {
  test("gets the original result and applies nothing", async () => {
    const service = await startWithFollowers();

    const first = await announce(service, { idempotencyKey: KEY });
    const repeat = await announce(service, { idempotencyKey: KEY });

    expect(repeat.status).toBe(201);
    const original = await announcementIn(first);
    expect(await announcementIn(repeat)).toEqual(original);
    expect(service.writes().map((write) => write.id)).toEqual([original.id]);
  });

  test.each([
    ["another message", { announcement: { ...NEW_SEASON, message: "Season three." } }],
    ["a test in place of the real one", { announcement: { ...NEW_SEASON, test: true } }],
    ["another Show", { showId: "show_fog" }],
  ])("but with %s is a 422 that applies nothing", async (_, changed) => {
    const service = await startWithFollowers();
    const original = await announcementIn(await announce(service, { idempotencyKey: KEY }));

    const response = await announce(service, { idempotencyKey: KEY, ...changed });

    expect(response.status).toBe(422);
    expect(await problemIn(response)).toMatchObject({
      type: "tag:podcast-service.example,2026:idempotency-key-reused",
      title: "Idempotency-Key is already used",
      status: 422,
    });
    expect(service.writes()).toHaveLength(1);
    const repeat = await announce(service, { idempotencyKey: KEY });
    expect(await announcementIn(repeat)).toEqual(original);
  });
});

describe.each(["before", "after"] as const)(
  "a key whose first request is held, with the write applied %s the hold",
  (apply) => {
    function startHeld(holdMs: number) {
      return startWithFollowers([
        { operation: "sendAnnouncement", call: 1, kind: "hold-reply", holdMs, apply },
      ]);
    }

    test("answers 409 to a repeat until the hold ends, even if the caller hung up", async () => {
      const service = await startHeld(LONG_HOLD_MS);
      await announceAndHangUp(service, { idempotencyKey: KEY });

      const repeat = await announce(service, { idempotencyKey: KEY });

      expect(repeat.status).toBe(409);
      expect(await problemIn(repeat)).toMatchObject({
        type: "tag:podcast-service.example,2026:idempotency-key-in-progress",
        title: "A request is outstanding for this Idempotency-Key",
        status: 409,
      });
      expect(service.writes()).toHaveLength(apply === "before" ? 1 : 0);
    });

    test("answers 422 to other content while it is held", async () => {
      const service = await startHeld(LONG_HOLD_MS);
      await announceAndHangUp(service, { idempotencyKey: KEY });

      const response = await announce(service, { idempotencyKey: KEY, showId: "show_fog" });

      expect(response.status).toBe(422);
    });

    test("gives a repeat the original result once the hold has ended", async () => {
      const service = await startHeld(HOLD_MS);

      const original = await announcementIn(await announce(service, { idempotencyKey: KEY }));
      const repeat = await announce(service, { idempotencyKey: KEY });

      expect(repeat.status).toBe(201);
      expect(await announcementIn(repeat)).toEqual(original);
      expect(service.writes().map((write) => write.id)).toEqual([original.id]);
    });

    test("gives a caller that hung up the result when it repeats for long enough", async () => {
      const service = await startHeld(HOLD_MS);
      await announceAndHangUp(service, { idempotencyKey: KEY });

      const result = await vi.waitFor(async () => {
        const repeat = await announce(service, { idempotencyKey: KEY });
        expect(repeat.status).toBe(201);
        return announcementIn(repeat);
      }, SETTLED_WITHIN);

      expect(service.writes().map((write) => write.id)).toEqual([result.id]);
    });
  },
);

describe("a key", () => {
  test("belongs to one account", async () => {
    const service = await startWithFollowers();

    const ana = await announce(service, { idempotencyKey: KEY });
    const ben = await announce(service, { token: BEN, showId: "show_rail", idempotencyKey: KEY });

    expect((await announcementIn(ana)).recipientCount).toBe(1200);
    expect((await announcementIn(ben)).recipientCount).toBe(35);
    expect(service.writes().map((write) => write.token)).toEqual([ANA, BEN]);
  });

  test("that differs lets the same content be sent again, which is a duplicate", async () => {
    const service = await startWithFollowers();

    await announce(service, { idempotencyKey: '"monday"' });
    await announce(service, { idempotencyKey: '"Monday"' });

    expect(service.duplicates()).toHaveLength(1);
  });

  test.each([
    ["without its quotes", "monday"],
    ["that is empty", '""'],
    ["with a quote that is not escaped", '"mon"day"'],
    ["with parameters", '"monday";v=1'],
    ["sent twice", '"monday", "tuesday"'],
  ])("%s is a 400 that names the header", async (_, idempotencyKey) => {
    const service = await startWithFollowers();

    const response = await announce(service, { idempotencyKey });

    expect(response.status).toBe(400);
    expect((await problemIn(response)).detail).toContain("Idempotency-Key");
    expect(service.writes()).toEqual([]);
  });

  test("may hold escaped quotes and backslashes", async () => {
    const service = await startWithFollowers();

    const response = await announce(service, { idempotencyKey: String.raw`"a \"b\" \\ c"` });

    expect(response.status).toBe(201);
  });
});

describe("a key whose first request was not carried out", () => {
  test.each([
    ["400", { announcement: { message: "" } }],
    ["403", { showId: "show_rail" }],
    ["404", { showId: "show_none" }],
  ])("because of a %s still works for a correct request", async (status, wrong) => {
    const service = await startWithFollowers();
    const refused = await announce(service, { idempotencyKey: KEY, ...wrong });
    expect(String(refused.status)).toBe(status);

    const response = await announce(service, { idempotencyKey: KEY });

    expect(response.status).toBe(201);
    expect(service.writes()).toHaveLength(1);
  });

  test("because the sender is not verified gives that same answer again", async () => {
    const service = await startWithFollowers();
    const sending = { token: CLEO, showId: "show_moss", idempotencyKey: KEY };

    const first = await problemIn(await announce(service, sending));
    const repeat = await problemIn(await announce(service, sending));

    expect(first.status).toBe(403);
    expect(repeat).toEqual(first);
  });

  test.each([
    { kind: "drop-request" },
    { kind: "limit-rate", retryAfterSeconds: 7 },
    { kind: "be-unavailable" },
  ] as const)("because of the fault $kind still works for a repeat", async (fault) => {
    const service = await startWithFollowers([
      { operation: "sendAnnouncement", call: 1, ...fault },
    ]);
    await Promise.allSettled([announce(service, { idempotencyKey: KEY })]);
    expect(service.writes()).toEqual([]);

    const response = await announce(service, { idempotencyKey: KEY });

    expect(response.status).toBe(201);
    expect(service.writes()).toHaveLength(1);
  });
});

test.each(["drop-reply", "garble-reply"] as const)(
  "after the fault %s a repeat with the key gets the result of the one applied write",
  async (kind) => {
    const service = await startWithFollowers([{ operation: "sendAnnouncement", call: 1, kind }]);
    await Promise.allSettled([announce(service, { idempotencyKey: KEY })]);
    const applied = service.writes().map((write) => write.id);
    expect(applied).toHaveLength(1);

    const repeat = await announce(service, { idempotencyKey: KEY });

    expect(applied).toEqual([(await announcementIn(repeat)).id]);
    expect(service.writes()).toHaveLength(1);
  },
);
