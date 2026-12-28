import { lookup } from "node:dns/promises";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { assertOk } from "@aclx/core/testing";
import { describe, expect, test } from "vitest";

import { temporaryFolder } from "./episodes.ts";
import {
  CLOSED,
  everyTry,
  HOLD_MS,
  hurryTheClock,
  MAYBE,
  SILENT,
  SLOW_TEST_MS,
  TIMEOUT_ENV,
  TRIED,
} from "./faults.ts";
import { META, start, TOKEN } from "./start.ts";

const NIGHT_TRAINS = { title: "Night Trains", description: "Stories from sleeper cars" };

describe("show create", () => {
  test("creates a Show and returns it with its ID and creation time", async () => {
    const { service, podyard } = await start();

    const { envelope, exitCode } = await podyard.run("show create", NIGHT_TRAINS);

    expect(envelope).toEqual({
      ok: true,
      data: {
        id: service.writes()[0]?.id,
        title: "Night Trains",
        description: "Stories from sleeper cars",
        followerCount: 0,
        createdAt: expect.any(String) as unknown,
      },
      meta: META,
    });
    expect(exitCode).toBe(0);
    expect(service.writes()).toHaveLength(1);
  });

  test("prints only the new ID with --value", async () => {
    const { service, podyard } = await start();

    const { stdout, stderr } = await podyard.run([
      "show",
      "create",
      "--title=Night Trains",
      "--description=Sleeper cars",
      "--value=id",
    ]);

    expect(stdout).toBe(`${service.writes()[0]?.id}\n`);
    expect(stderr).toBe("");
  });

  test("reads the description from a file, as it is written", async () => {
    const folder = await temporaryFolder();
    await writeFile(join(folder, "about.md"), 'Sleeper cars,\n"night" & day');
    const { podyard } = await start();

    const { envelope } = await podyard.run(
      ["show", "create", "--title", "Night Trains", "--description-file", "about.md"],
      { cwd: folder },
    );

    expect(envelope).toMatchObject({
      ok: true,
      data: { title: "Night Trains", description: 'Sleeper cars,\n"night" & day' },
    });
  });

  test("creates a second Show with the same title", async () => {
    const { service, podyard } = await start();
    const first = await podyard.run("show create", NIGHT_TRAINS);
    assertOk(first);

    const second = await podyard.run("show create", NIGHT_TRAINS);

    assertOk(second);
    expect(second.envelope.data.id).not.toBe(first.envelope.data.id);
    expect(service.writes()).toHaveLength(2);
  });

  test.each([
    { kind: "drop-reply", duplicates: 1, writes: 2 },
    { kind: "drop-request", duplicates: 0, writes: 1 },
  ] as const)(
    "repeated without a check after $kind, it leaves $duplicates duplicate",
    async ({ kind, duplicates, writes }) => {
      const { service, podyard } = await start({
        faults: [{ operation: "createShow", call: 1, kind }],
      });
      await podyard.run("show create", NIGHT_TRAINS);

      const repeated = await podyard.run("show create", NIGHT_TRAINS);

      assertOk(repeated);
      expect(service.duplicates()).toHaveLength(duplicates);
      expect(service.writes()).toHaveLength(writes);
    },
  );

  test("fails as unknown and suggests looking the Show up when the reply is lost", async () => {
    const { service, podyard } = await start({
      faults: [{ operation: "createShow", call: 1, kind: "drop-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("show create", NIGHT_TRAINS);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: `The Show "Night Trains" may or may not have been created. Look it up; createdAt tells it from an older one with the same title. If it is not there, wait and look again, since the request may still be carried out, before you create it again. ${CLOSED}${MAYBE}`,
        outcome: "unknown",
        recovery: {
          strategy: "reconcile",
          command: "podyard show get 'Night Trains'",
          argv: ["podyard", "show", "get", "Night Trains"],
        },
        details: { cause: "network" },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
    expect(service.writes()).toHaveLength(1);
  });

  test("fails the same way when the request is lost, though nothing was applied", async () => {
    const { service, podyard } = await start({
      faults: [{ operation: "createShow", call: 1, kind: "drop-request" }],
    });

    const { envelope, exitCode } = await podyard.run("show create", NIGHT_TRAINS);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: `The Show "Night Trains" may or may not have been created. Look it up; createdAt tells it from an older one with the same title. If it is not there, wait and look again, since the request may still be carried out, before you create it again. ${CLOSED}${MAYBE}`,
        outcome: "unknown",
        recovery: {
          strategy: "reconcile",
          command: "podyard show get 'Night Trains'",
          argv: ["podyard", "show", "get", "Night Trains"],
        },
        details: { cause: "network" },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
    expect(service.writes()).toEqual([]);
  });

  test.each([
    { apply: "before", applied: 1 },
    { apply: "after", applied: 0 },
  ] as const)(
    "fails as unknown on a timeout, with the write applied $apply the hold",
    async ({ apply, applied }) => {
      const { service, podyard } = await start({
        env: TIMEOUT_ENV,
        faults: [{ operation: "createShow", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply }],
      });

      const { envelope, exitCode } = await podyard.run("show create", NIGHT_TRAINS);

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: `The Show "Night Trains" may or may not have been created. Look it up; createdAt tells it from an older one with the same title. If it is not there, wait and look again, since the request may still be carried out, before you create it again. ${SILENT}${MAYBE}`,
          outcome: "unknown",
          recovery: {
            strategy: "reconcile",
            command: "podyard show get 'Night Trains'",
            argv: ["podyard", "show", "get", "Night Trains"],
          },
          details: { cause: "timeout" },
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
      faults: [{ operation: "createShow", call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("show create", NIGHT_TRAINS);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in show create",
        outcome: "unknown",
        recovery: { strategy: "reconcile" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
    expect(service.writes()).toHaveLength(1);
  });

  test("fails with the time to wait when the service limits the rate", async () => {
    const { service, podyard } = await start({
      faults: [{ operation: "createShow", call: 1, kind: "limit-rate", retryAfterSeconds: 7 }],
    });

    const { envelope, exitCode } = await podyard.run("show create", NIGHT_TRAINS);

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
    expect(service.writes()).toEqual([]);
  });

  test("fails as not applied when the service is unavailable", async () => {
    const { service, podyard } = await start({
      faults: everyTry({ operation: "createShow", call: 1, kind: "be-unavailable" }),
    });

    const { envelope, exitCode } = await podyard.run("show create", NIGHT_TRAINS);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: `The Podcast service cannot answer now (status 503)${TRIED}`,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause: "upstream" },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
    expect(service.writes()).toEqual([]);
  });

  test.each(["127.0.0.1", "localhost"])(
    "fails as not applied when %s refuses the connection",
    async (host) => {
      hurryTheClock();
      const { service, podyard } = await start();
      await service.stop();
      const url = service.url.replace("127.0.0.1", host);
      const { address, family } = await lookup(host);
      const tried = `${family === 6 ? `[${address}]` : address}:${new URL(url).port}`;

      const { envelope, exitCode } = await podyard.run("show create", NIGHT_TRAINS, {
        env: { PODYARD_URL: url, PODYARD_TOKEN: TOKEN },
      });

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: `Cannot connect to the Podcast service at ${url} (ECONNREFUSED at ${tried})${TRIED}`,
          outcome: "not_applied",
          recovery: { strategy: "retry" },
          details: { cause: "network" },
        },
        meta: META,
      });
      expect(exitCode).toBe(4);
    },
    SLOW_TEST_MS,
  );

  test("fails as not signed in when the service rejects the token", async () => {
    const { service, podyard } = await start({ env: { PODYARD_TOKEN: "token-old" } });

    const { envelope, exitCode } = await podyard.run("show create", NIGHT_TRAINS);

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
});
