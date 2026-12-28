import { chmod } from "node:fs/promises";
import { join } from "node:path";

import type { RunResult } from "@aclx/core/testing";
import type { PodcastService, PodcastServiceOptions } from "@aclx/podcast-service";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import { ACCOUNTS, coverFile, recording, temporaryFolder, TIDE_TABLES } from "./episodes.ts";
import { start, TOKEN } from "./start.ts";

const LIST = ["show", "list"];
const CREATE = ["show", "create", "--title=Night Trains", "--description=Sleeper cars"];
const LOGIN = { strategy: "manual", command: "podyard self auth login --profile live" };
const NOT_ACCEPTED =
  "The Podcast service does not accept the credentials of this request (status 401), also with a newer token. The request was tried 2 times";

const READ_ONLY_FILE = 0o400;
const WRITABLE_FILE = 0o600;

const startedSchema = z.object({ data: z.object({ link: z.string() }) });

type Setup = {
  readonly service: PodcastService;
  readonly config: string;
  readonly run: (argv: readonly string[]) => Promise<RunResult>;
};

async function signedIn(faults: PodcastServiceOptions["faults"]): Promise<Setup> {
  const { service, podyard } = await start({
    accounts: ACCOUNTS,
    faults,
    signIns: { pollSeconds: 0.05 },
  });
  const config = await temporaryFolder();
  const run: Setup["run"] = async (argv) =>
    podyard.run(argv, { env: { PODYARD_CONFIG_DIR: config } });
  await run(["self", "profile", "set", "live", "--url", service.url]);
  const { envelope } = await run(["self", "auth", "login", "--method", "device"]);
  service.approve(startedSchema.parse(envelope).data.link, TOKEN);
  await run(["self", "auth", "finish"]);
  return { service, config, run };
}

async function publishWithCover(): Promise<readonly string[]> {
  const { audio } = await recording();
  return [
    "episode",
    "publish",
    audio,
    "--title=Night crossing",
    "--description=",
    `--cover=${await coverFile()}`,
    `--show=${TIDE_TABLES.id}`,
  ];
}

describe("podyard with a token that the service refuses before it expires", () => {
  test("reads with a renewed one, which the next command uses too", async () => {
    const { service, run } = await signedIn([
      { operation: "listShows", call: 1, kind: "refuse-token" },
    ]);

    const listed = await run(LIST);
    const next = await run(LIST);

    for (const { envelope } of [listed, next]) {
      expect(envelope).toMatchObject({ ok: true, data: [{ id: TIDE_TABLES.id }, {}] });
    }
    expect(service.renewals()).toBe(1);
  });

  test("goes on with a list on its second page", async () => {
    const { service, run } = await signedIn([
      { operation: "listShows", call: 2, kind: "refuse-token" },
    ]);

    const { envelope } = await run([...LIST, "--all", "--limit", "1"]);

    expect(envelope).toMatchObject({ ok: true, data: [{ id: TIDE_TABLES.id }, {}] });
    expect(service.renewals()).toBe(1);
  });

  test("creates a Show once", async () => {
    const { service, run } = await signedIn([
      { operation: "createShow", call: 1, kind: "refuse-token" },
    ]);

    const { envelope } = await run(CREATE);

    expect(envelope).toMatchObject({ ok: true, data: { title: "Night Trains" } });
    expect(service.writes()).toMatchObject([{ operation: "createShow" }]);
    expect(service.renewals()).toBe(1);
  });

  test.each([
    { step: "the upload", operation: "createEpisode" },
    { step: "the cover", operation: "setEpisodeCover" },
  ] as const)(
    "finishes a publish from $step on, and makes no step twice",
    async ({ operation }) => {
      const { service, run } = await signedIn([{ operation, call: 1, kind: "refuse-token" }]);

      const { envelope } = await run(await publishWithCover());

      expect(envelope).toMatchObject({ ok: true, data: { showId: TIDE_TABLES.id } });
      expect(service.writes().map((write) => write.operation)).toEqual([
        "createEpisode",
        "setEpisodeCover",
        "updateEpisode",
      ]);
      expect(service.renewals()).toBe(1);
    },
  );
});

describe("podyard when no renewed token helps", () => {
  test("asks for a sign-in after the renewed one is refused too, and changes nothing", async () => {
    const { service, run } = await signedIn([
      { operation: "createShow", call: 1, kind: "refuse-token" },
      { operation: "createShow", call: 2, kind: "refuse-token" },
    ]);

    const { envelope, exitCode } = await run(CREATE);

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: NOT_ACCEPTED,
        outcome: "not_applied",
        recovery: LOGIN,
      },
    });
    expect(exitCode).toBe(3);
    expect(service.writes()).toEqual([]);
    expect(service.renewals()).toBe(1);
  });

  test("can be run again after the renewal got no answer", async () => {
    const { service, run } = await signedIn([
      { operation: "createShow", call: 1, kind: "refuse-token" },
      { operation: "renewTokens", call: 1, kind: "drop-request" },
    ]);

    const lost = await run(CREATE);
    const again = await run(CREATE);

    expect(lost.envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: `The connection to the sign-in server at ${service.url} closed before its reply arrived (ECONNRESET)`,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
      },
    });
    expect(again.envelope).toMatchObject({ ok: true });
    expect(service.writes()).toHaveLength(1);
    expect(service.renewals()).toBe(1);
  });

  test("names the Draft that a publish has made when the sign-in cannot be renewed here", async () => {
    const { service, config, run } = await signedIn([
      { operation: "setEpisodeCover", call: 1, kind: "refuse-token" },
    ]);
    const publish = await publishWithCover();
    const lock = join(config, "sign-in-turns", "live.lock");
    await chmod(lock, READ_ONLY_FILE);

    const { envelope } = await run(publish);
    await chmod(lock, WRITABLE_FILE);

    const [draft] = service.writes();
    const id = String(draft?.id);
    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringMatching(
          new RegExp(
            `^Created the Draft ${id}\\. .*Could not write .*live\\.lock.*Ask the user to make it writable$`,
            "u",
          ),
        ) as unknown,
        outcome: "partial",
        recovery: { strategy: "reconcile", command: `podyard episode get --profile live ${id}` },
      },
    });
    expect(service.writes()).toHaveLength(1);
    expect(service.renewals()).toBe(0);
  });

  test("asks at once for another PODYARD_TOKEN", async () => {
    const { service, podyard } = await start({
      faults: [{ operation: "createShow", call: 1, kind: "refuse-token" }],
    });

    const { envelope } = await podyard.run(CREATE);

    expect(envelope).toHaveProperty("error", {
      code: "AUTH_REQUIRED",
      message:
        "The Podcast service does not accept the credentials of this request (status 401). The token came from PODYARD_TOKEN, so ask the user to set that variable to another one",
      outcome: "not_applied",
      recovery: { strategy: "manual" },
    });
    expect(service.writes()).toEqual([]);
  });
});
