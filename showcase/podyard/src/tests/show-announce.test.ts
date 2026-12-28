import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { assertOk } from "@aclx/core/testing";
import type { PodcastService, StartingAccount } from "@aclx/podcast-service";
import { describe, expect, test } from "vitest";

import { ACCOUNTS, temporaryFolder } from "./episodes.ts";
import { startStandIn } from "./stand-in.ts";
import { META, start, TOKEN } from "./start.ts";

const HOLD_MS = 60_000;
const SLOW_TEST_MS = 15_000;

const ANNOUNCEMENT = {
  id: expect.stringMatching(/^announcement_/u) as unknown,
  recipientCount: 1200,
};

const HELLO = { show: "show_tide", message: 'Season two starts on "Monday".\nÀ bientôt!' };
const YES = { flags: { yes: true } };
const KEY = "launch-2026-12:01";
const KEYED = { flags: { yes: true, idempotencyKey: KEY } };

const UNVERIFIED: readonly StartingAccount[] = ACCOUNTS.map((account) => ({
  ...account,
  senderEmailVerified: false,
}));

describe("show announce", () => {
  test("fails without Confirmation and sends nothing", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, exitCode } = await podyard.run("show announce", HELLO);

    expect(envelope).toMatchObject({
      ok: false,
      error: { code: "CONFIRMATION_REQUIRED", outcome: "not_started" },
    });
    expect(exitCode).toBe(2);
    expect(service.writes()).toEqual([]);
  });

  test("sends the message to every follower with --yes", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, exitCode } = await podyard.run([
      "show",
      "announce",
      "show_tide",
      "--message",
      HELLO.message,
      "--yes",
    ]);

    expect(envelope).toEqual({ ok: true, data: ANNOUNCEMENT, meta: META });
    expect(exitCode).toBe(0);
    expect(service.writes()).toMatchObject([
      {
        operation: "sendAnnouncement",
        content: { showId: "show_tide", message: HELLO.message, test: false },
      },
    ]);
  });

  test("sends a test to the owner alone, without --yes", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope } = await podyard.run("show announce", { ...HELLO, test: true });

    expect(envelope).toEqual({
      ok: true,
      data: { ...ANNOUNCEMENT, recipientCount: 1 },
      meta: META,
    });
    expect(service.writes()).toMatchObject([{ content: { message: HELLO.message, test: true } }]);
  });
});

test("show announce reads a long message from a file, as it is written", async () => {
  const cwd = await temporaryFolder();
  await writeFile(join(cwd, "news.md"), HELLO.message);
  const { service, podyard } = await start({ accounts: ACCOUNTS });

  const { exitCode } = await podyard.run(
    ["show", "announce", "show_tide", "--message-file", "news.md", "--yes"],
    { cwd },
  );

  expect(exitCode).toBe(0);
  expect(service.writes()).toMatchObject([{ content: { message: HELLO.message } }]);
});

describe("show announce to a Show it may not announce to", () => {
  test("fails as not found when no Show has the ID", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, exitCode } = await podyard.run(
      "show announce",
      { ...HELLO, show: "show_none" },
      YES,
    );

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "No Show has the ID show_none.",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
    expect(service.writes()).toEqual([]);
  });

  test("fails without permission for a Show of another account", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, exitCode } = await podyard.run(
      "show announce",
      { ...HELLO, show: "show_ben" },
      YES,
    );

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "PERMISSION_DENIED",
        message: "The Show show_ben belongs to another account.",
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
    expect(service.writes()).toEqual([]);
  });

  test.each([
    { audience: "every follower", input: HELLO },
    { audience: "the owner alone", input: { ...HELLO, test: true } },
  ])("needs the user to verify the sender email to reach $audience", async ({ input }) => {
    const { service, podyard } = await start({ accounts: UNVERIFIED });

    const { envelope, exitCode } = await podyard.run("show announce", input, YES);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "USER_ACTION_REQUIRED",
        message:
          "The account's owner must verify the sender email before it can send an Announcement, a test included. Ask the user to do it",
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
    expect(service.writes()).toEqual([]);
  });

  test("fails as not signed in when the service rejects the token", async () => {
    const { podyard } = await start({ env: { PODYARD_TOKEN: "token-old" } });

    const { envelope, exitCode } = await podyard.run("show announce", HELLO, YES);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "AUTH_REQUIRED",
        message:
          "The Podcast service does not accept the credentials of this request (status 401). The token came from PODYARD_TOKEN, so ask the user to set that variable to another one",
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
  });
});

describe("show announce, when the service refuses with a problem document", () => {
  test.each([
    {
      reply: "a documented type under other wording",
      problem: {
        type: "tag:podcast-service.example,2026:sender-email-not-verified",
        title: "Forbidden",
        detail: "The Show show_tide belongs to another account.",
      },
      error: { code: "USER_ACTION_REQUIRED", outcome: "not_applied" },
    },
    {
      reply: "no type, which means about:blank",
      problem: { title: "Sender email not verified", detail: "The Show is not yours." },
      error: { code: "PERMISSION_DENIED", outcome: "not_applied" },
    },
    {
      reply: "a type that is not documented",
      problem: {
        type: "tag:podcast-service.example,2026:other",
        title: "Forbidden",
        detail: "No.",
      },
      error: { code: "INTERNAL", outcome: "unknown" },
    },
  ])("goes by its type alone: $reply", async ({ problem, error }) => {
    const { podyard } = await start();
    const url = await startStandIn((_request, response) => {
      response
        .writeHead(403, { "content-type": "application/problem+json" })
        .end(JSON.stringify({ status: 403, ...problem }));
    });

    const { envelope } = await podyard.run("show announce", HELLO, {
      ...YES,
      env: { PODYARD_URL: url, PODYARD_TOKEN: TOKEN },
    });

    expect(envelope).toMatchObject({ ok: false, error });
  });
});

async function sendDirectly(
  service: PodcastService,
  idempotencyKeyHeader: string,
  message: string,
): Promise<unknown> {
  const response = await fetch(`${service.url}/shows/show_tide/announcements`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}`, "idempotency-key": idempotencyKeyHeader },
    body: JSON.stringify({ message, test: false }),
  });
  return response.json();
}

describe("show announce with an Idempotency key", () => {
  test("repeated, returns the first result and sends nothing again", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const first = await podyard.run("show announce", HELLO, KEYED);
    const repeated = await podyard.run("show announce", HELLO, KEYED);

    assertOk(first);
    assertOk(repeated);
    expect(repeated.envelope.data).toEqual(first.envelope.data);
    expect(service.writes()).toHaveLength(1);
  });

  test("hands over a key that holds a quote and a backslash as it was given", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });
    const idempotencyKey = String.raw`say"hi"\now`;

    const sent = await podyard.run("show announce", HELLO, {
      flags: { yes: true, idempotencyKey },
    });
    const direct = await sendDirectly(service, String.raw`"say\"hi\"\\now"`, HELLO.message);

    assertOk(sent);
    expect(direct).toEqual(sent.envelope.data);
    expect(service.writes()).toHaveLength(1);
  });

  test.each([
    { other: "another message", input: { ...HELLO, message: "Season three" } },
    { other: "another Show", input: { ...HELLO, show: "show_night" } },
    { other: "a test", input: { ...HELLO, test: true } },
  ])("used again for $other, is a conflict to correct, and sends nothing", async ({ input }) => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });
    assertOk(await podyard.run("show announce", HELLO, KEYED));

    const { envelope, exitCode } = await podyard.run("show announce", input, KEYED);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "CONFLICT",
        message:
          "The Idempotency key was already used with another Show, message or --test, so this Announcement was not sent. Give it a new key",
        outcome: "not_applied",
        recovery: { strategy: "correct_input" },
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
    expect(service.writes()).toHaveLength(1);
  });

  test.each([
    { apply: "before", applied: 1 },
    { apply: "after", applied: 0 },
  ] as const)(
    "repeated while the first request is still being processed, asks to repeat it with the same key ($applied applied)",
    async ({ apply, applied }) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        faults: [
          { operation: "sendAnnouncement", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply },
        ],
      });
      await podyard.run("show announce", HELLO, {
        ...KEYED,
        env: { PODYARD_URL: service.url, PODYARD_TOKEN: TOKEN, PODYARD_TIMEOUT_MS: "2000" },
      });

      const { envelope, exitCode } = await podyard.run("show announce", HELLO, KEYED);

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "CONFLICT",
          message:
            "The first request with this Idempotency key is still being processed, so the Announcement may or may not have been sent. Repeat the command later with the same key to get its result",
          outcome: "unknown",
          recovery: { strategy: "retry_same_key" },
        },
        meta: META,
      });
      expect(exitCode).toBe(1);
      expect(service.writes()).toHaveLength(applied);
    },
    SLOW_TEST_MS,
  );

  test("repeated until the first request is processed, returns its result and sends once", async () => {
    const { service, podyard } = await start({
      accounts: ACCOUNTS,
      faults: [
        {
          operation: "sendAnnouncement",
          call: 1,
          kind: "hold-reply",
          holdMs: 1000,
          apply: "before",
        },
      ],
    });
    const first = podyard.run("show announce", HELLO, KEYED);
    await expect.poll(() => service.writes()).toHaveLength(1);

    await expect
      .poll(async () => (await podyard.run("show announce", HELLO, KEYED)).envelope, {
        timeout: SLOW_TEST_MS,
      })
      .toEqual({
        ok: true,
        data: { id: service.writes()[0]?.id, recipientCount: 1200 },
        meta: META,
      });
    expect(await first).toMatchObject({ exitCode: 0 });
    expect(service.writes()).toHaveLength(1);
  });
});
