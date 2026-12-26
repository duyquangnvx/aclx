import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PodcastService, PodcastServiceOptions } from "@aclx/podcast-service";
import { describe, expect, onTestFinished, test } from "vitest";
import { z } from "zod";

import { runBinary } from "./binary.ts";
import { TIDE_TABLES } from "./episodes.ts";
import { ANA, PACKAGE_ROOT, start, TOKEN } from "./start.ts";

const LOGIN = ["self", "auth", "login", "--method", "device"];
const FINISH = ["self", "auth", "finish"];
const LIST = ["show", "list"];

const EXPIRES_AT_ONCE = 0.001;
const HOUR = 3600;
const HOLD_MS = 6000;
const TIME_FOR_PROCESSES_MS = 60_000;

const LISTED = { ok: true, data: [{ id: TIDE_TABLES.id }] };
const SIGN_IN_AGAIN = {
  code: "AUTH_REQUIRED",
  outcome: "not_started",
  recovery: { strategy: "manual", command: "podyard self auth login --profile default" },
};

const startedSchema = z.object({ data: z.object({ link: z.string() }) });

type Machine = (argv: readonly string[]) => Promise<unknown>;

type Setup = {
  readonly service: PodcastService;
  readonly podyard: Machine;
  readonly signIn: () => Promise<void>;
  readonly onCopy: () => Promise<Machine>;
};

async function binaryWithExpiredToken(
  faults: PodcastServiceOptions["faults"] = [],
): Promise<Setup> {
  const { service } = await start({
    accounts: [{ ...ANA, shows: [TIDE_TABLES] }],
    faults,
    signIns: { pollSeconds: 0.05, accessTokenSeconds: [EXPIRES_AT_ONCE, HOUR] },
  });
  const folder = await mkdtemp(join(tmpdir(), "podyard-renewal-"));
  onTestFinished(() => rm(folder, { recursive: true }));

  const machine =
    (config: string): Machine =>
    async (argv) => {
      const env = { PODYARD_CONFIG_DIR: join(folder, config), PODYARD_URL: service.url };
      const { stdout, stderr } = await runBinary(PACKAGE_ROOT, argv, env);
      const envelope: unknown = JSON.parse(stdout === "" ? stderr : stdout);
      return envelope;
    };
  const podyard = machine("config");
  const signIn = async (): Promise<void> => {
    const { data } = startedSchema.parse(await podyard(LOGIN));
    service.approve(data.link, TOKEN);
    await podyard(FINISH);
  };
  const onCopy = async (): Promise<Machine> => {
    await cp(join(folder, "config"), join(folder, "copy"), { recursive: true });
    return machine("copy");
  };
  await signIn();
  return { service, podyard, signIn, onCopy };
}

describe(
  "podyard with an access token that has expired",
  { timeout: TIME_FOR_PROCESSES_MS },
  () => {
    test("renews it once for two processes that start at the same time", async () => {
      const { service, podyard } = await binaryWithExpiredToken();

      const both = await Promise.all([podyard(LIST), podyard(LIST)]);

      for (const envelope of both) expect(envelope).toMatchObject(LISTED);
      expect(service.renewals()).toBe(1);
    });

    test("stays signed in when the Deadline comes while the service holds the reply", async () => {
      const { service, podyard } = await binaryWithExpiredToken([
        { operation: "renewTokens", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
      ]);

      const stopped = await podyard([...LIST, "--timeout", "3s"]);
      const next = await podyard(LIST);

      expect(stopped).toMatchObject({
        error: { code: "DEADLINE_EXCEEDED", outcome: "not_started" },
      });
      expect(next).toMatchObject(LISTED);
      expect(service.renewals()).toBe(1);
    });

    test("needs a new sign-in after the reply to a renewal was lost", async () => {
      const { podyard, signIn } = await binaryWithExpiredToken([
        { operation: "renewTokens", call: 1, kind: "drop-reply" },
      ]);

      const lost = await podyard(LIST);
      const next = await podyard(LIST);
      await signIn();
      const after = await podyard(LIST);

      expect(lost).toMatchObject({
        error: { code: "UNAVAILABLE", outcome: "not_started", recovery: { strategy: "retry" } },
      });
      expect(next).toMatchObject({ error: SIGN_IN_AGAIN });
      expect(after).toMatchObject(LISTED);
    });

    test("needs a new sign-in when a copy of its configuration has used the refresh token", async () => {
      const { service, podyard, onCopy } = await binaryWithExpiredToken();
      const copy = await onCopy();

      const there = await copy(LIST);
      const here = await podyard(LIST);

      expect(there).toMatchObject(LISTED);
      expect(here).toMatchObject({ error: SIGN_IN_AGAIN });
      expect(service.renewals()).toBe(1);
    });
  },
);
