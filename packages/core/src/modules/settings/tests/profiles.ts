import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished } from "vitest";
import { z } from "zod";

import type { Cli, HostView } from "../../../index.ts";
import { testCli, type TestClient, type TestOptions } from "../../../testing.ts";
import type { LoadedCommand } from "../../definition/define.ts";

const REMOVE_RETRIES = 5;

type Shape = NonNullable<Cli["settings"]>;

export const settings = {
  url: z.url().describe("The service's URL"),
  timeoutMs: z.number().int().min(1).default(25_000).describe("How long to wait"),
};

export const LIVE = "https://live.example";
export const STAGING = "https://staging.example";

export const show: LoadedCommand = {
  description: "Show what the factory got",
  output: z.record(z.string(), z.unknown()),
  execution: { effect: "read" },
  errors: [],
  run: ({ deps }) => deps,
};

export const write: LoadedCommand = {
  description: "Save",
  output: z.null(),
  execution: { effect: "destructive", idempotency: "natural" },
  errors: [],
  planOutput: z.null(),
  plan: () => null,
  run: () => null,
};

export function cliWith(
  commands: Readonly<Record<string, LoadedCommand>>,
  shape: Shape = settings,
): Cli {
  return {
    name: "pod-yard",
    settings: shape,
    commands: Object.fromEntries(
      Object.entries(commands).map(([name, command]) => [
        name,
        async () => ({ input: command.input, default: command }),
      ]),
    ),
    deps: { load: async () => ({ default: ({ settings: values }: HostView<Shape>) => values }) },
  };
}

type Profiles = Readonly<Record<string, readonly string[]>>;

export async function clientWith(
  profiles: Profiles,
  cli: Cli = cliWith({ cmd: show }),
  options: TestOptions = {},
): Promise<TestClient> {
  const client = testCli(cli, options);
  onTestFinished(() => client[Symbol.asyncDispose]());
  for (const [name, flags] of Object.entries(profiles)) {
    const { stderr } = await client.run(["self", "profile", "set", name, ...flags], { env: {} });
    expect(stderr).toBe("");
  }
  return client;
}

export async function tempDir(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "aclx-settings-"));
  onTestFinished(async () => {
    await rm(directory, { recursive: true, force: true, maxRetries: REMOVE_RETRIES });
  });
  return directory;
}

export async function filesIn(directory: string): Promise<readonly string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => join(parentPath, name));
}
