import { assertFail, assertOk } from "@aclx/core/testing";
import { describe, expect, test } from "vitest";

import { ACCOUNTS } from "./episodes.ts";
import { ANA, META, start } from "./start.ts";

const CLOSED = "The connection to the Podcast service closed before its reply arrived";

const FIELDS = ["id", "title", "description", "followerCount", "createdAt"];

const TIDE_TABLES = {
  id: "show_tide",
  title: "Tide Tables",
  description: "Life by the sea",
  followerCount: 1200,
  createdAt: "2026-03-01T08:00:00.000Z",
};
const NIGHT_TRAINS = { ...TIDE_TABLES, id: "show_night", title: "Night Trains" };

describe("show list", () => {
  test("lists the account's Shows, and no other account's", async () => {
    const { podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, exitCode } = await podyard.run("show list");

    expect(envelope).toEqual({
      ok: true,
      data: [TIDE_TABLES, NIGHT_TRAINS],
      meta: { ...META, count: 2, nextCursor: null, fields: FIELDS },
    });
    expect(exitCode).toBe(0);
  });

  test("reads the next page with the cursor of the one before", async () => {
    const { podyard } = await start({ accounts: ACCOUNTS });

    const first = await podyard.run("show list", {}, { flags: { limit: 1 } });
    assertOk(first);
    const { nextCursor } = first.envelope.meta;
    if (nextCursor === null) throw new Error("Expected a second page");
    const second = await podyard.run("show list", {}, { flags: { limit: 1, cursor: nextCursor } });

    expect(first.envelope.data).toEqual([TIDE_TABLES]);
    expect(second.envelope).toEqual({
      ok: true,
      data: [NIGHT_TRAINS],
      meta: { ...META, count: 1, nextCursor: null, fields: FIELDS },
    });
  });

  test("returns 20 Shows on a page, 100 at most, and every one with --all", async () => {
    const shows = Array.from({ length: 101 }, (_, index) => ({
      ...TIDE_TABLES,
      id: `show_${index}`,
    }));
    const { podyard } = await start({ accounts: [{ ...ANA, shows }] });

    const usual = await podyard.run("show list", {}, { flags: { fields: ["id"] } });
    const largest = await podyard.run("show list", {}, { flags: { fields: ["id"], limit: 100 } });
    const tooLarge = await podyard.run("show list", {}, { flags: { limit: 101 } });
    const every = await podyard.run("show list", {}, { flags: { fields: ["id"], all: true } });

    assertOk(usual);
    assertOk(largest);
    assertFail(tooLarge, "INVALID_INPUT");
    assertOk(every);
    expect(usual.envelope.meta.count).toBe(20);
    expect(largest.envelope.meta.count).toBe(100);
    expect(every.envelope.data).toEqual(shows.map(({ id }) => ({ id })));
  });

  test("lists nothing for an account without Shows", async () => {
    const { podyard } = await start();

    const { envelope } = await podyard.run("show list");

    expect(envelope).toEqual({
      ok: true,
      data: [],
      meta: { ...META, count: 0, nextCursor: null, fields: FIELDS },
    });
  });

  test.each([
    { pages: "one page", flags: [] },
    { pages: "every page", flags: ["--all"] },
  ])("fails as input to correct for a cursor it never returned, on $pages", async ({ flags }) => {
    const { podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, exitCode } = await podyard.run([
      "show",
      "list",
      "--cursor",
      "junk",
      ...flags,
    ]);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Invalid input for show list",
        outcome: "not_applied",
        recovery: { strategy: "correct_input" },
        issues: [
          {
            path: [],
            kind: "invalid",
            message:
              "--cursor: Expected the nextCursor of an earlier page of this list. Leave it out to start from the first page",
          },
        ],
      },
      meta: META,
    });
    expect(exitCode).toBe(2);
  });

  test("fails as not signed in when the service rejects the token", async () => {
    const { podyard } = await start({ env: { PODYARD_TOKEN: "token-old" } });

    const { envelope, exitCode } = await podyard.run("show list");

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "AUTH_REQUIRED",
        message:
          "The Podcast service does not accept the token in PODYARD_TOKEN. Ask the user for a valid one",
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
  });
});

describe("show list when a request goes wrong", () => {
  test.each([
    { fault: { kind: "drop-reply" }, env: {}, cause: "network", message: CLOSED },
    { fault: { kind: "drop-request" }, env: {}, cause: "network", message: CLOSED },
    {
      fault: { kind: "hold-reply", holdMs: 60_000, apply: "before" },
      env: { PODYARD_TIMEOUT_MS: "300" },
      cause: "timeout",
      message: "The Podcast service did not reply within 300 ms",
    },
    {
      fault: { kind: "be-unavailable" },
      env: {},
      cause: "upstream",
      message: "The Podcast service cannot answer now and did not carry the request out",
    },
  ] as const)("advises a retry after $fault.kind", async ({ fault, env, cause, message }) => {
    const { podyard } = await start({
      accounts: ACCOUNTS,
      env,
      faults: [{ operation: "listShows", call: 1, ...fault }],
    });

    const { envelope, exitCode } = await podyard.run("show list");

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
  });

  test("passes on the time to wait when the service limits the rate", async () => {
    const { podyard } = await start({
      accounts: ACCOUNTS,
      faults: [{ operation: "listShows", call: 1, kind: "limit-rate", retryAfterSeconds: 7 }],
    });

    const { envelope, exitCode } = await podyard.run("show list");

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "RATE_LIMITED",
        message: "The Podcast service is limiting requests and did not carry this one out",
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { retryAfterMs: 7000 },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
  });

  test("fails as INTERNAL when it cannot read the reply", async () => {
    const { podyard } = await start({
      accounts: ACCOUNTS,
      faults: [{ operation: "listShows", call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("show list");

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in show list",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
  });

  test("a later page that fails with --all leaves no partial list", async () => {
    const { podyard } = await start({
      accounts: ACCOUNTS,
      faults: [{ operation: "listShows", call: 2, kind: "drop-reply" }],
    });

    const { envelope, stdout } = await podyard.run(
      "show list",
      {},
      { flags: { all: true, limit: 1 } },
    );

    expect(stdout).toBe("");
    expect(envelope).toMatchObject({
      ok: false,
      error: { code: "UNAVAILABLE", outcome: "not_applied", recovery: { strategy: "retry" } },
    });
  });
});
