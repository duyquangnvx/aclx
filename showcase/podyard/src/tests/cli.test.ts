import { fork } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { checkCli } from "@aclx/core/testing";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import { cli } from "../cli.ts";
import { PACKAGE_ROOT, start, TOKEN } from "./start.ts";

const manifestSchema = z.object({ bin: z.object({ podyard: z.string() }) });

const RUN_META = {
  runId: expect.any(String) as unknown,
  durationMs: expect.any(Number) as unknown,
  warnings: [],
};

async function runBinary(
  args: readonly string[],
  env: Readonly<Record<string, string>>,
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number | null }> {
  const manifest = await readFile(join(PACKAGE_ROOT, "package.json"), "utf8");
  const { bin } = manifestSchema.parse(JSON.parse(manifest));
  const child = fork(join(PACKAGE_ROOT, bin.podyard), args, { env, execArgv: [], silent: true });
  if (child.stdout === null || child.stderr === null) {
    throw new Error("Expected the binary's output to be piped");
  }
  const [stdout, stderr] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "exit"),
  ]);
  return { stdout, stderr, exitCode: child.exitCode };
}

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
        app: {
          environment: {
            PODYARD_URL: "The Podcast service's URL. Required",
            PODYARD_TOKEN: "The account's token. Required",
            PODYARD_TIMEOUT_MS:
              "How long to wait for a reply, in milliseconds from 1 to 120000; 25000 when unset",
          },
        },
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
      accounts: [{ token: TOKEN, senderEmailVerified: true, shows: [tideTables] }],
    });

    const { stdout, stderr, exitCode } = await runBinary(["show", "get", "Tide Tables"], {
      PODYARD_URL: service.url,
      PODYARD_TOKEN: TOKEN,
    });

    expect(JSON.parse(stdout)).toEqual({ ok: true, data: tideTables, meta: RUN_META });
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("writes a failure to stderr and exits 4 when the reply to a write is lost", async () => {
    const { service } = await start({
      faults: [{ operation: "createShow", call: 1, kind: "drop-reply" }],
    });

    const { stdout, stderr, exitCode } = await runBinary(
      ["show", "create", "--title", "Night Trains", "--description", "Sleeper cars"],
      { PODYARD_URL: service.url, PODYARD_TOKEN: TOKEN },
    );

    expect(stdout).toBe("");
    expect(JSON.parse(stderr)).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message:
          "The connection to the Podcast service closed before its reply arrived, so the request may or may not have been carried out",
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
