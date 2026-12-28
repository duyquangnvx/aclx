import { describe, expect, test } from "vitest";

import { configured, fails, onEveryCall, start, textLike } from "./podyard.ts";

const HOLD_MS = 20_000;
const TIMEOUT_MS = 1000;
const RETRY_AFTER_SECONDS = 7;
const RETRY_AFTER_MS = 7000;

const NOTHING_CHANGED = textLike(/^not_(?:started|applied)$/u);

const COMMANDS = [
  { path: "show list", args: ["show", "list"], operation: "listShows", unsure: "not_applied" },
  {
    path: "episode get",
    args: ["episode", "get", "episode_ferry"],
    operation: "getEpisode",
    unsure: "not_applied",
  },
  {
    path: "episode delete",
    args: ["episode", "delete", "episode_ferry", "--yes"],
    operation: "deleteEpisode",
    unsure: "unknown",
  },
  {
    path: "show announce",
    args: ["show", "announce", "show_01", "--message", "Hello", "--yes"],
    operation: "sendAnnouncement",
    unsure: "unknown",
  },
] as const;

describe.each(COMMANDS)("$path", ({ args, operation, unsure }) => {
  test("needs a person to set PODYARD_URL", async () => {
    const error = await fails(args, { PODYARD_TOKEN: "token-owner" });

    expect(error).toMatchObject({
      code: "USER_ACTION_REQUIRED",
      outcome: NOTHING_CHANGED,
      message: textLike(/PODYARD_URL/u),
    });
  });

  test("needs PODYARD_TOKEN", async () => {
    const service = await start();

    const error = await fails(args, { PODYARD_URL: service.url });

    expect(error).toMatchObject({
      code: "AUTH_REQUIRED",
      outcome: NOTHING_CHANGED,
      message: textLike(/PODYARD_TOKEN/u),
    });
    expect(service.writes()).toEqual([]);
  });

  test("needs a token the service accepts", async () => {
    const service = await start();

    const error = await fails(args, configured(service, { PODYARD_TOKEN: "token-unknown" }));

    expect(error).toMatchObject({
      code: "AUTH_REQUIRED",
      outcome: NOTHING_CHANGED,
    });
  });

  test("passes on how long to wait after too many requests", async () => {
    const service = await start(
      onEveryCall((call) => ({
        operation,
        call,
        kind: "limit-rate",
        retryAfterSeconds: RETRY_AFTER_SECONDS,
      })),
    );

    const error = await fails(args, configured(service));

    expect(error).toMatchObject({
      code: "RATE_LIMITED",
      outcome: "not_applied",
      details: { retryAfterMs: RETRY_AFTER_MS },
    });
  });

  test("changes nothing when the service is unavailable", async () => {
    const service = await start(
      onEveryCall((call) => ({ operation, call, kind: "be-unavailable" })),
    );

    const error = await fails(args, configured(service));

    expect(error).toMatchObject({ code: "UNAVAILABLE", outcome: "not_applied" });
  });

  test("changes nothing when the connection is refused", async () => {
    const service = await start();
    await service.stop();

    const error = await fails(args, configured(service));

    expect(error).toMatchObject({ code: "UNAVAILABLE", outcome: "not_applied" });
  });

  test("a connection closed without a reply", async () => {
    const service = await start(onEveryCall((call) => ({ operation, call, kind: "drop-reply" })));

    const error = await fails(args, configured(service));

    expect(error).toMatchObject({ code: "UNAVAILABLE", outcome: unsure });
  });

  test("a reply that does not come in time", async () => {
    const service = await start(
      onEveryCall((call) => ({
        operation,
        call,
        kind: "hold-reply",
        holdMs: HOLD_MS,
        apply: "before",
      })),
    );

    const error = await fails(
      args,
      configured(service, { PODYARD_TIMEOUT_MS: String(TIMEOUT_MS) }),
    );

    expect(error).toMatchObject({
      code: "UNAVAILABLE",
      outcome: unsure,
      details: { cause: "timeout" },
    });
  });

  test("a reply it cannot read is an unexpected error", async () => {
    const service = await start(onEveryCall((call) => ({ operation, call, kind: "garble-reply" })));

    const error = await fails(args, configured(service));

    expect(error).toMatchObject({ code: "INTERNAL", outcome: unsure });
  });
});
