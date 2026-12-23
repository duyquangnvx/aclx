import { assertFail } from "@aclx/core/testing";
import type { StartingAccount } from "@aclx/podcast-service";
import { describe, expect, test } from "vitest";

import { META, start, TOKEN } from "./start.ts";

const TIDE_TABLES = {
  id: "show_tide",
  title: "Tide Tables",
  description: "Life by the sea",
  followerCount: 1200,
  createdAt: "2026-03-01T08:00:00.000Z",
};
const NIGHT_TRAINS = {
  id: "show_night",
  title: "Night Trains / Nachtzüge?",
  description: "Stories from sleeper cars",
  followerCount: 3,
  createdAt: "2026-04-01T08:00:00.000Z",
};
const NAMED_LIKE_AN_ID = {
  id: "show_odd",
  title: "show_tide",
  description: "Named after another Show",
  followerCount: 0,
  createdAt: "2026-05-01T08:00:00.000Z",
};

const accounts: readonly StartingAccount[] = [
  { token: TOKEN, senderEmailVerified: true, shows: [TIDE_TABLES, NIGHT_TRAINS, NAMED_LIKE_AN_ID] },
  {
    token: "token-ben",
    senderEmailVerified: true,
    shows: [{ ...TIDE_TABLES, id: "show_ben", title: "Ben's Bikes" }],
  },
];

describe("show get", () => {
  test.each([
    { by: "its ID", show: "show_night", found: NIGHT_TRAINS },
    { by: "its exact title", show: "Night Trains / Nachtzüge?", found: NIGHT_TRAINS },
    { by: "its ID before another Show's title", show: "show_tide", found: TIDE_TABLES },
  ])("finds a Show by $by", async ({ show, found }) => {
    const { podyard } = await start({ accounts });

    const { envelope, exitCode } = await podyard.run("show get", { show });

    expect(envelope).toEqual({ ok: true, data: found, meta: META });
    expect(exitCode).toBe(0);
  });

  test.each(["show_none", "tide tables", "Tide", "Ben's Bikes", ".."])(
    "fails as not found for %j",
    async (show) => {
      const { podyard } = await start({ accounts });

      const { envelope, exitCode } = await podyard.run("show get", { show });

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: `No Show has the ID or the exact title ${JSON.stringify(show)}`,
          outcome: "not_applied",
          recovery: { strategy: "none" },
        },
        meta: META,
      });
      expect(exitCode).toBe(1);
    },
  );

  test("fails with every ID when several Shows have the title, over more than one page", async () => {
    const shows = Array.from({ length: 101 }, (_, index) => ({
      ...TIDE_TABLES,
      id: `show_${index}`,
    }));
    const { podyard } = await start({
      accounts: [{ token: TOKEN, senderEmailVerified: true, shows: [NIGHT_TRAINS, ...shows] }],
    });

    const { envelope, exitCode } = await podyard.run("show get", { show: "Tide Tables" });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "AMBIGUOUS",
        message: '101 Shows have the title "Tide Tables". Look one up by its ID',
        outcome: "not_applied",
        recovery: { strategy: "correct_input" },
        details: { candidates: shows.map(({ id }) => id) },
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
  });

  test("fails without permission for a Show of another account", async () => {
    const { podyard } = await start({ accounts });

    const { envelope, exitCode } = await podyard.run("show get", { show: "show_ben" });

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
  });
});

describe.each([
  { step: "the lookup by ID", operation: "getShow" },
  { step: "the search by title", operation: "listShows" },
] as const)("show get when $step goes wrong", ({ operation }) => {
  test.each(["drop-reply", "drop-request"] as const)("advises a retry after %s", async (kind) => {
    const { podyard } = await start({ accounts, faults: [{ operation, call: 1, kind }] });

    const { envelope, exitCode } = await podyard.run("show get", { show: "Tide Tables" });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: "The connection to the Podcast service closed before its reply arrived",
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause: "network" },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
  });

  test("advises a retry after a timeout", async () => {
    const { podyard } = await start({
      accounts,
      env: { PODYARD_TIMEOUT_MS: "300" },
      faults: [{ operation, call: 1, kind: "hold-reply", holdMs: 60_000, apply: "before" }],
    });

    const { envelope, exitCode } = await podyard.run("show get", { show: "Tide Tables" });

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

  test("fails as INTERNAL when it cannot read the reply", async () => {
    const { podyard } = await start({
      accounts,
      faults: [{ operation, call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("show get", { show: "Tide Tables" });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in show get",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
  });

  test("passes on the time to wait when the service limits the rate", async () => {
    const { podyard } = await start({
      accounts,
      faults: [{ operation, call: 1, kind: "limit-rate", retryAfterSeconds: 7 }],
    });

    const { envelope, exitCode } = await podyard.run("show get", { show: "Tide Tables" });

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

  test("advises a retry when the service is unavailable", async () => {
    const { podyard } = await start({
      accounts,
      faults: [{ operation, call: 1, kind: "be-unavailable" }],
    });

    const { envelope, exitCode } = await podyard.run("show get", { show: "Tide Tables" });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: "The Podcast service cannot answer now and did not carry the request out",
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause: "upstream" },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
  });
});

describe("show get, as show create suggests it after a lost reply", () => {
  test.each([
    { kind: "drop-reply", outcome: "finds the Show that was created", ok: true },
    { kind: "drop-request", outcome: "finds none", ok: false },
  ] as const)("$outcome after $kind", async ({ kind, ok }) => {
    const { service, podyard } = await start({
      faults: [{ operation: "createShow", call: 1, kind }],
    });
    const lost = await podyard.run("show create", { title: "-- 'Tide'", description: "" });
    assertFail(lost, "UNAVAILABLE");
    const { recovery } = lost.envelope.error;
    if (recovery.command === undefined) throw new Error("Expected a suggested command");

    const { envelope } = await podyard.run(recovery.argv.slice(1));

    expect(envelope?.ok).toBe(ok);
    expect(envelope).toMatchObject(
      ok
        ? { data: { id: service.writes()[0]?.id, title: "-- 'Tide'" } }
        : { error: { code: "NOT_FOUND" } },
    );
  });
});
