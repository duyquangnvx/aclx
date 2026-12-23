import { join } from "node:path";

import { testCli, type TestClient } from "@aclx/core/testing";
import {
  type PodcastService,
  type PodcastServiceOptions,
  startPodcastService,
} from "@aclx/podcast-service";
import { expect, onTestFinished } from "vitest";

import { cli } from "../cli.ts";

export const PACKAGE_ROOT = join(import.meta.dirname, "..", "..");

export const TOKEN = "token-ana";

export const META = { runId: expect.any(String) as unknown, durationMs: 0, warnings: [] };

type Setup = Partial<PodcastServiceOptions> & {
  readonly env?: Readonly<Record<string, string>>;
};

/** Starts a Podcast service with one empty account, and `podyard` signed in to it. */
export async function start({ env = {}, ...options }: Setup = {}): Promise<{
  readonly service: PodcastService;
  readonly podyard: TestClient;
}> {
  const service = await startPodcastService({
    accounts: [{ token: TOKEN, senderEmailVerified: true, shows: [] }],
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
