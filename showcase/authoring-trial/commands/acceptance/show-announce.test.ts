import { expect, test, vi } from "vitest";

import {
  configured,
  endOutage,
  fails,
  NEWCOMER,
  onEveryCall,
  podyard,
  start,
  STRANGER,
  succeeds,
  textLike,
} from "./podyard.ts";

const HOLD_MS = 30_000;
const APPLIED_WITHIN_MS = 20_000;

const MESSAGE = 'Season two starts on "Monday".\nÀ bientôt!';
const ANNOUNCE = ["show", "announce", "show_03", "--message", MESSAGE];
const KEY = "launch-2026-12:01";
const KEYED = [...ANNOUNCE, "--yes", "--idempotency-key", KEY];

const ANNOUNCEMENT = { id: textLike(/^announcement_/u), recipientCount: 30 };

test("fails without Confirmation and sends nothing", async () => {
  const service = await start();

  const error = await fails(ANNOUNCE, configured(service));

  expect(error.code).toBe("CONFIRMATION_REQUIRED");
  expect(service.writes()).toEqual([]);
});

test("sends the message to every follower once confirmed", async () => {
  const service = await start();

  const { data } = await succeeds([...ANNOUNCE, "--yes"], configured(service));

  expect(data).toEqual(ANNOUNCEMENT);
  expect(service.writes()).toMatchObject([
    {
      operation: "sendAnnouncement",
      content: { showId: "show_03", message: MESSAGE, test: false },
    },
  ]);
});

test("--test sends to the owner alone and needs no Confirmation", async () => {
  const service = await start();

  const { data } = await succeeds([...ANNOUNCE, "--test"], configured(service));

  expect(data).toEqual({ ...ANNOUNCEMENT, recipientCount: 1 });
  expect(service.writes()).toMatchObject([{ content: { message: MESSAGE, test: true } }]);
});

test("refuses an empty message before it sends anything", async () => {
  const service = await start();

  const error = await fails(
    ["show", "announce", "show_03", "--message", "", "--yes"],
    configured(service),
  );

  expect(error.code).toBe("INVALID_INPUT");
  expect(service.writes()).toEqual([]);
});

test("a repeated Idempotency key returns the first result and sends nothing again", async () => {
  const service = await start();

  const first = await succeeds(KEYED, configured(service));
  const second = await succeeds(KEYED, configured(service));

  expect(first.data).toEqual(ANNOUNCEMENT);
  expect(second.data).toEqual(first.data);
  expect(service.writes()).toHaveLength(1);
});

test("hands over a key that holds a quote and a backslash", async () => {
  const service = await start();
  const odd = [...ANNOUNCE, "--yes", "--idempotency-key", String.raw`say"hi"\now`];

  const first = await succeeds(odd, configured(service));
  const second = await succeeds(odd, configured(service));

  expect(second.data).toEqual(first.data);
  expect(service.writes()).toHaveLength(1);
});

test("without a key, a repeat sends again", async () => {
  const service = await start();

  await succeeds([...ANNOUNCE, "--yes"], configured(service));
  await succeeds([...ANNOUNCE, "--yes"], configured(service));

  expect(service.writes()).toHaveLength(2);
});

test("a key used for other content is a conflict that the caller corrects", async () => {
  const service = await start();
  await succeeds(KEYED, configured(service));

  const error = await fails(
    ["show", "announce", "show_03", "--message", "Other", "--yes", "--idempotency-key", KEY],
    configured(service),
  );

  expect(error).toMatchObject({
    code: "CONFLICT",
    outcome: "not_applied",
    recovery: { strategy: "correct_input" },
  });
  expect(service.writes()).toHaveLength(1);
});

test("a repeat while the first request is still being processed asks for the same key", async () => {
  const service = await start([
    {
      operation: "sendAnnouncement",
      call: 1,
      kind: "hold-reply",
      holdMs: HOLD_MS,
      apply: "before",
    },
  ]);
  const first = podyard(KEYED, configured(service, { PODYARD_TIMEOUT_MS: String(HOLD_MS * 2) }));
  await vi.waitUntil(() => service.writes().length === 1, { timeout: APPLIED_WITHIN_MS });

  const error = await fails(KEYED, configured(service));

  expect(error).toMatchObject({
    code: "CONFLICT",
    outcome: "unknown",
    recovery: { strategy: "retry_same_key" },
  });
  await service.stop();
  await first;
});

test.each(["drop-reply", "drop-request"] as const)(
  "after %s, repeating with the same key sends once",
  async (kind) => {
    const service = await start(
      onEveryCall((call) => ({ operation: "sendAnnouncement", call, kind })),
    );

    const lost = await fails(KEYED, configured(service));
    await endOutage(service, "POST", "/shows/show_03/announcements");
    const { data } = await succeeds(KEYED, configured(service));

    expect(lost).toMatchObject({
      code: "UNAVAILABLE",
      outcome: "unknown",
      recovery: { strategy: "retry_same_key" },
    });
    expect(data).toEqual(ANNOUNCEMENT);
    expect(service.writes()).toHaveLength(1);
  },
);

test("a lost reply without a key tells the caller to find out what happened", async () => {
  const service = await start(
    onEveryCall((call) => ({ operation: "sendAnnouncement", call, kind: "drop-reply" })),
  );

  const error = await fails([...ANNOUNCE, "--yes"], configured(service));

  expect(error).toMatchObject({
    code: "UNAVAILABLE",
    outcome: "unknown",
    recovery: { strategy: "reconcile" },
  });
  expect(service.writes()).toHaveLength(1);
});

test("does not find an ID that no Show has", async () => {
  const service = await start();

  const error = await fails(
    ["show", "announce", "show_ghost", "--message", MESSAGE, "--yes"],
    configured(service),
  );

  expect(error).toMatchObject({ code: "NOT_FOUND", outcome: "not_applied" });
});

test("has no permission for another account's Show", async () => {
  const service = await start();

  const error = await fails(
    [...ANNOUNCE, "--yes"],
    configured(service, { PODYARD_TOKEN: STRANGER }),
  );

  expect(error).toMatchObject({ code: "PERMISSION_DENIED", outcome: "not_applied" });
});

test("a person has to verify the sender email first", async () => {
  const service = await start();

  const error = await fails(
    ["show", "announce", "show_new", "--message", MESSAGE, "--yes"],
    configured(service, { PODYARD_TOKEN: NEWCOMER }),
  );

  expect(error).toMatchObject({ code: "USER_ACTION_REQUIRED", outcome: "not_applied" });
  expect(service.writes()).toEqual([]);
});
