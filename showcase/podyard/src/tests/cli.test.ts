import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { checkCli } from "@aclx/core/testing";
import { describe, expect, test } from "vitest";

import { cli } from "../cli.ts";
import { runBinary } from "./binary.ts";
import { recording } from "./episodes.ts";
import { CLOSED, MAYBE } from "./faults.ts";
import { ANA, PACKAGE_ROOT, start, TOKEN } from "./start.ts";

const RUN_META = {
  runId: expect.any(String) as unknown,
  durationMs: expect.any(Number) as unknown,
  warnings: [],
  profile: null,
};

describe("podyard", () => {
  test("passes the framework's check of the whole CLI", async () => {
    expect(await checkCli(cli, { packageRoot: PACKAGE_ROOT })).toEqual([]);
  });

  test("names the environment variables it reads in its context", async () => {
    const { podyard } = await start();

    const { envelope } = await podyard.run(["--context"], { env: {} });

    expect(envelope).toMatchObject({
      ok: true,
      data: {
        name: "podyard",
        environment: {
          PODYARD_URL: {
            description: "The Podcast service's URL, such as https://podcasts.example.com",
            required: true,
          },
          PODYARD_TIMEOUT_MS: {
            description:
              "How long to wait for a reply, in milliseconds from 1 to 120000; 25000 when unset",
            required: false,
          },
          PODYARD_PROFILE: {
            description: "The Profile to use when --profile names none",
            required: false,
          },
          PODYARD_TOKEN: {
            description: "An access token that signs one call in, without a Profile",
            required: false,
          },
        },
        app: null,
      },
    });
  });
});

describe("the built binary", () => {
  test("writes a success to stdout and exits 0", async () => {
    const tideTables = {
      id: "show_tide",
      title: "Tide Tables",
      description: "Life by the sea",
      followerCount: 1200,
      createdAt: "2026-03-01T08:00:00.000Z",
    };
    const { service } = await start({
      accounts: [{ ...ANA, shows: [tideTables] }],
    });

    const { stdout, stderr, exitCode } = await runBinary(
      PACKAGE_ROOT,
      ["show", "get", "Tide Tables"],
      {
        PODYARD_URL: service.url,
        PODYARD_TOKEN: TOKEN,
      },
    );

    expect(JSON.parse(stdout)).toEqual({ ok: true, data: tideTables, meta: RUN_META });
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("writes nothing to stderr when it sends many requests", async () => {
    const { service } = await start();
    const { description, audio } = await recording();
    const episodes = Array.from({ length: 30 }, (_, index) => ({
      title: `Part ${String(index + 1)}`,
      description,
      audio,
    }));
    const input = join(dirname(audio), "input.json");
    await writeFile(input, JSON.stringify({ episodes }));

    const { stderr, exitCode } = await runBinary(
      PACKAGE_ROOT,
      ["episode", "import", "--input", input],
      { PODYARD_URL: service.url, PODYARD_TOKEN: TOKEN },
    );

    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
    expect(service.writes()).toHaveLength(30);
  });

  test("writes a failure to stderr and exits 4 when the reply to a write is lost", async () => {
    const { service } = await start({
      faults: [{ operation: "createShow", call: 1, kind: "drop-reply" }],
    });

    const { stdout, stderr, exitCode } = await runBinary(
      PACKAGE_ROOT,
      ["show", "create", "--title", "Night Trains", "--description", "Sleeper cars"],
      { PODYARD_URL: service.url, PODYARD_TOKEN: TOKEN },
    );

    expect(stdout).toBe("");
    expect(JSON.parse(stderr)).toEqual({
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
      meta: RUN_META,
    });
    expect(exitCode).toBe(4);
    expect(service.writes()).toHaveLength(1);
  });
});
