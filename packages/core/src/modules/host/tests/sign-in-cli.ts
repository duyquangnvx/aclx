import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { onTestFinished } from "vitest";

import type { SignInServer } from "./sign-in-server.ts";
import { startFixture } from "./start-fixture.ts";

const REMOVE_RETRIES = 5;

export const FINISH: readonly string[] = ["self", "auth", "finish"];

type Ran = { readonly envelope: unknown; readonly tookMs: number };

/** The built fixture CLI with a configuration directory of its own. `start` starts it as a process, and `run` waits until that has ended. */
export type StartedCli = {
  readonly start: (argv: readonly string[]) => ReturnType<typeof startFixture>;
  readonly run: (argv: readonly string[]) => Promise<Ran>;
};

/** The fixture CLI with a sign-in that waits for the server's approval. */
export async function waitingCli(
  built: string,
  { url }: Pick<SignInServer, "url">,
  onFinished: typeof onTestFinished = onTestFinished,
  variables: Readonly<Record<string, string>> = {},
): Promise<StartedCli> {
  const config = await mkdtemp(join(tmpdir(), "aclx-outlasting-"));
  onFinished(async () => {
    await rm(config, { recursive: true, force: true, maxRetries: REMOVE_RETRIES });
  });
  const env = {
    ...variables,
    FIXTURE_AUTH: "is declared",
    FIXTURE_URL: url,
    FIXTURE_CONFIG_DIR: config,
  };
  const start: StartedCli["start"] = (argv) => startFixture(built, argv, env);
  const run: StartedCli["run"] = async (argv) => {
    const startedAt = performance.now();
    const child = start(argv);
    const [stdout, stderr] = await Promise.all([text(child.stdout), text(child.stderr)]);
    const envelope: unknown = JSON.parse(stdout === "" ? stderr : stdout);
    return { envelope, tookMs: performance.now() - startedAt };
  };
  await run(["self", "auth", "login"]);
  return { start, run };
}
