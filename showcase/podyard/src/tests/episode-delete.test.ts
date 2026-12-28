import type { ServerResponse } from "node:http";

import type { PodcastService } from "@aclx/podcast-service";
import { describe, expect, test } from "vitest";

import {
  everyTry,
  FAILED_READS,
  hurryTheClock,
  LOST_REPEATED_WRITES,
  REFUSED,
  SLOW_TEST_MS,
} from "./faults.ts";
import { deleteFerry, WITH_FERRY } from "./ferry.ts";
import { startStandIn } from "./stand-in.ts";
import { META, start, TOKEN } from "./start.ts";

const DELETE = { episode: "episode_ferry" };
const YES = { flags: { yes: true } };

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
          "The Podcast service does not accept the credentials of this request (status 401). The token came from PODYARD_TOKEN, so ask the user to set that variable to another one",
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
    expect(service.writes()).toEqual([]);
  });

  test.each(FAILED_READS)(
    "deletes nothing and advises a retry when the lookup meets $fault.kind",
    async ({ fault, env, ...failure }) => {
      const { service, podyard } = await start({
        accounts: WITH_FERRY,
        env,
        faults: everyTry({ operation: "getEpisode", call: 1, ...fault }),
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
  test.each(LOST_REPEATED_WRITES)(
    "is unknown after $fault.kind with $applied write applied, and a retry succeeds",
    async ({ fault, env, applied, cause, message }) => {
      const { service, podyard } = await start({
        accounts: WITH_FERRY,
        env,
        faults: everyTry({ operation: "deleteEpisode", call: 1, ...fault }),
      });

      const lost = await podyard.run("episode delete", DELETE, YES);
      const writesWhenLost = service.writes().length;
      const retried = await podyard.run("episode delete", DELETE, YES);

      expect(lost.envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message,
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

  test("succeeds and has not found it deleted when only its own first try can have deleted it", async () => {
    hurryTheClock();
    const { service, podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation: "deleteEpisode", call: 1, kind: "drop-reply" }],
    });

    const { envelope } = await podyard.run("episode delete", DELETE, YES);

    expect(envelope).toEqual({
      ok: true,
      data: { id: "episode_ferry", alreadyDeleted: false },
      meta: META,
    });
    expect(service.writes()).toHaveLength(1);
  });

  test.each(REFUSED)("deletes nothing after $fault.kind", async ({ fault, ...failure }) => {
    const { service, podyard } = await start({
      accounts: WITH_FERRY,
      faults: everyTry({ operation: "deleteEpisode", call: 1, ...fault }),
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
        recovery: { strategy: "reconcile" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
    expect(service.writes()).toHaveLength(1);
  });
});
