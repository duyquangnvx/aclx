import type { ServerResponse } from "node:http";

import type { PodcastService } from "@aclx/podcast-service";
import { describe, expect, test } from "vitest";

import { deleteFerry, WITH_FERRY } from "./ferry.ts";
import { startStandIn } from "./stand-in.ts";
import { META, start, TOKEN } from "./start.ts";

const TIMEOUT_MS = 2000;
const HOLD_MS = 60_000;
const SLOW_TEST_MS = 15_000;

const CLOSED = "The connection to the Podcast service closed before its reply arrived";
const SILENT = "The Podcast service did not reply within 2000 ms";
const MAYBE = ", so the request may or may not have been carried out";

const env = { PODYARD_TIMEOUT_MS: String(TIMEOUT_MS) };

const DELETE = { episode: "episode_ferry" };
const YES = { flags: { yes: true } };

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

const REFUSED = [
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
] as const;

describe("episode delete", () => {
  test("fails without Confirmation and deletes nothing", async () => {
    const { service, podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode } = await podyard.run("episode delete", DELETE);

    expect(envelope).toMatchObject({
      ok: false,
      error: { code: "CONFIRMATION_REQUIRED", outcome: "not_started" },
    });
    expect(exitCode).toBe(2);
    expect(service.writes()).toEqual([]);
  });

  test("deletes the Episode with --yes", async () => {
    const { service, podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode } = await podyard.run([
      "episode",
      "delete",
      "episode_ferry",
      "--yes",
    ]);

    expect(envelope).toEqual({
      ok: true,
      data: { id: "episode_ferry", alreadyDeleted: false },
      meta: META,
    });
    expect(exitCode).toBe(0);
    expect(service.writes()).toMatchObject([{ operation: "deleteEpisode", id: "episode_ferry" }]);
  });

  test("shows the Episode with --dry-run, without --yes, and deletes nothing", async () => {
    const { service, podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode } = await podyard.run("episode delete", DELETE, {
      flags: { dryRun: true },
    });

    expect(envelope).toEqual({
      ok: true,
      plan: { id: "episode_ferry", title: "The last ferry", alreadyDeleted: false },
      meta: META,
    });
    expect(exitCode).toBe(0);
    expect(service.writes()).toEqual([]);
  });

  test("succeeds for an Episode that was already deleted, and says so", async () => {
    const { service, podyard } = await start({ accounts: WITH_FERRY });
    await deleteFerry(service);

    const planned = await podyard.run("episode delete", DELETE, { flags: { dryRun: true } });
    const repeated = await podyard.run("episode delete", DELETE, YES);

    expect(planned.envelope).toEqual({
      ok: true,
      plan: { id: "episode_ferry", title: null, alreadyDeleted: true },
      meta: META,
    });
    expect(repeated.envelope).toEqual({
      ok: true,
      data: { id: "episode_ferry", alreadyDeleted: true },
      meta: META,
    });
    expect(repeated.exitCode).toBe(0);
    expect(service.writes()).toHaveLength(1);
  });

  test("succeeds and says so when someone else deletes the Episode after it was looked up", async () => {
    const { service, podyard } = await start({ accounts: WITH_FERRY });
    const url = await startStandIn(({ method = "", url: path = "" }, response) => {
      void passOnAndDeleteOnceRead(service, method, path, response);
    });

    const { envelope } = await podyard.run("episode delete", DELETE, {
      ...YES,
      env: { PODYARD_URL: url, PODYARD_TOKEN: TOKEN },
    });

    expect(envelope).toEqual({
      ok: true,
      data: { id: "episode_ferry", alreadyDeleted: true },
      meta: META,
    });
    expect(service.writes()).toHaveLength(1);
  });
});

async function passOnAndDeleteOnceRead(
  service: PodcastService,
  method: string,
  path: string,
  response: ServerResponse,
): Promise<void> {
  const headers = { authorization: `Bearer ${TOKEN}` };
  const reply = await fetch(`${service.url}${path}`, { method, headers });
  const body = await reply.text();
  if (method === "GET") await deleteFerry(service);
  response.writeHead(reply.status).end(body);
}

describe.each([
  { run: "a real run", flags: { yes: true } },
  { run: "a dry run", flags: { dryRun: true } },
])("episode delete in $run", ({ flags }) => {
  test("fails as not found for an ID that no Episode ever had", async () => {
    const { podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode } = await podyard.run(
      "episode delete",
      { episode: "episode_none" },
      { flags },
    );

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "No Episode has the ID episode_none.",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
  });

  test("fails without permission for an Episode of another account", async () => {
    const { service, podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode } = await podyard.run(
      "episode delete",
      { episode: "episode_ben" },
      { flags },
    );

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "PERMISSION_DENIED",
        message: "The Episode episode_ben belongs to another account.",
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
    expect(service.writes()).toEqual([]);
  });

  test("fails as not signed in when the service rejects the token", async () => {
    const { service, podyard } = await start({
      accounts: WITH_FERRY,
      env: { PODYARD_TOKEN: "token-old" },
    });

    const { envelope, exitCode } = await podyard.run("episode delete", DELETE, { flags });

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
    expect(service.writes()).toEqual([]);
  });

  test.each([
    ...LOST.map(({ fault, cause, message }) => ({
      fault,
      code: "UNAVAILABLE",
      message,
      details: { cause },
    })),
    ...REFUSED,
  ])(
    "deletes nothing and advises a retry when the lookup meets $fault.kind",
    async ({ fault, ...failure }) => {
      const { service, podyard } = await start({
        accounts: WITH_FERRY,
        env,
        faults: [{ operation: "getEpisode", call: 1, ...fault }],
      });

      const { envelope, exitCode } = await podyard.run("episode delete", DELETE, { flags });

      expect(envelope).toEqual({
        ok: false,
        error: { ...failure, outcome: "not_applied", recovery: { strategy: "retry" } },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toEqual([]);
    },
    SLOW_TEST_MS,
  );

  test("deletes nothing when it cannot read the reply to the lookup", async () => {
    const { service, podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation: "getEpisode", call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("episode delete", DELETE, { flags });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in episode delete",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
    expect(service.writes()).toEqual([]);
  });
});

describe("episode delete when the delete itself goes wrong", () => {
  test.each(LOST)(
    "is unknown after $fault.kind with $applied write applied, and a retry succeeds",
    async ({ fault, applied, cause, message }) => {
      const { service, podyard } = await start({
        accounts: WITH_FERRY,
        env,
        faults: [{ operation: "deleteEpisode", call: 1, ...fault }],
      });

      const lost = await podyard.run("episode delete", DELETE, YES);
      const writesWhenLost = service.writes().length;
      const retried = await podyard.run("episode delete", DELETE, YES);

      expect(lost.envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: `${message}${MAYBE}`,
          outcome: "unknown",
          recovery: { strategy: "retry" },
          details: { cause },
        },
        meta: META,
      });
      expect(lost.exitCode).toBe(4);
      expect(writesWhenLost).toBe(applied);
      expect(retried.envelope).toEqual({
        ok: true,
        data: { id: "episode_ferry", alreadyDeleted: applied === 1 },
        meta: META,
      });
      expect(service.writes()).toHaveLength(1);
    },
    SLOW_TEST_MS,
  );

  test.each(REFUSED)("deletes nothing after $fault.kind", async ({ fault, ...failure }) => {
    const { service, podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation: "deleteEpisode", call: 1, ...fault }],
    });

    const { envelope, exitCode } = await podyard.run("episode delete", DELETE, YES);

    expect(envelope).toEqual({
      ok: false,
      error: { ...failure, outcome: "not_applied", recovery: { strategy: "retry" } },
      meta: META,
    });
    expect(exitCode).toBe(4);
    expect(service.writes()).toEqual([]);
  });

  test("fails as INTERNAL and unknown when it cannot read the reply", async () => {
    const { service, podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation: "deleteEpisode", call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("episode delete", DELETE, YES);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in episode delete",
        outcome: "unknown",
        recovery: { strategy: "retry" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
    expect(service.writes()).toHaveLength(1);
  });
});
