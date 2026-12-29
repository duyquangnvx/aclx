import { join } from "node:path";

import { type RunResult, testCli, type TestClient } from "@aclx/core/testing";
import {
  type PodcastService,
  type PodcastServiceOptions,
  type StartingAccount,
  startPodcastService,
} from "@aclx/podcast-service";
import { expect, onTestFinished } from "vitest";

import { cli } from "../cli.ts";

export const PACKAGE_ROOT = join(import.meta.dirname, "..", "..");

export const TOKEN = "token-ana";

export const YES = { flags: { yes: true } };

export const META = {
  runId: expect.any(String) as unknown,
  durationMs: 0,
  warnings: [],
  profile: null,
};

export const ANA: StartingAccount = {
  token: TOKEN,
  senderEmailVerified: true,
  shows: [],
  episodes: [],
};

type Setup = Partial<PodcastServiceOptions> & {
  readonly env?: Readonly<Record<string, string>>;
};

/** Starts a Podcast service that holds the account of Ana, empty by default, and `podyard` signed in to it. */
export async function start({ env = {}, ...options }: Setup = {}): Promise<{
  readonly service: PodcastService;
  readonly podyard: TestClient;
}> {
  const service = await startPodcastService({
    accounts: [ANA],
    processingMs: 0,
    faults: [],
    ...options,
  });
  onTestFinished(() => service.stop());
  const podyard = testCli(cli, {
    packageRoot: PACKAGE_ROOT,
    env: { PODYARD_URL: service.url, PODYARD_TOKEN: TOKEN, ...env },
  });
  onTestFinished(() => podyard[Symbol.asyncDispose]());
  return { service, podyard };
}

/** Stores a token with a Profile, without the variables that `podyard` has from `start`. */
export async function signIn(
  podyard: TestClient,
  profile: string,
  token = TOKEN,
): Promise<RunResult> {
  return podyard.run(["self", "auth", "login", "--token-file", "-", "--profile", profile], {
    stdin: token,
    env: {},
  });
}
