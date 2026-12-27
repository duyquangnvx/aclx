import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { text } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";

import {
  type PodcastService,
  type PodcastServiceOptions,
  startPodcastService,
  type StartingShow,
} from "@aclx/podcast-service";
import { expect, onTestFinished } from "vitest";
import { z } from "zod";

export const MARLOW = { id: "account_marlow", name: "Marlow", token: "token-marlow" } as const;
export const REYES = { id: "account_reyes", name: "Reyes", token: "token-reyes" } as const;

const PROGRAM = z
  .string({ error: "Expected TRIAL_PROGRAM, the path of the program" })
  .parse(process.env["TRIAL_PROGRAM"]);
const RELOAD_MS = 100;

const successSchema = z.looseObject({
  ok: z.literal(true),
  data: z.unknown(),
  next: z.object({ argv: z.array(z.string()) }).optional(),
  meta: z.looseObject({ profile: z.string().nullable().optional() }),
});

const failureSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    outcome: z.string(),
    recovery: z.object({ strategy: z.string(), argv: z.array(z.string()).optional() }),
    details: z.unknown().optional(),
  }),
});

const startedSchema = z.object({ link: z.string() });

export type Success = z.infer<typeof successSchema>;
export type Failure = z.infer<typeof failureSchema>["error"];

interface Ended {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface With {
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: string;
}

/** A person's machine with the program under judgement on it, and nothing of it stored yet. `printed` is all it wrote. */
export interface Machine {
  readonly run: (args: readonly string[], given?: With) => Promise<Ended>;
  readonly succeeds: (args: readonly string[], given?: With) => Promise<Success>;
  readonly fails: (args: readonly string[], given?: With) => Promise<Failure>;
  readonly write: (name: string, content: string) => Promise<void>;
  readonly printed: () => string;
}

export function show(id: string, title: string): StartingShow {
  return { id, title, description: "", followerCount: 40, createdAt: "2026-03-01T08:00:00.000Z" };
}

/** A string that contains `part`, for `toMatchObject` and `toEqual`. */
export function textWith(part: string): unknown {
  return expect.stringContaining(part);
}

export async function startService(
  shows: { readonly marlow: readonly StartingShow[]; readonly reyes?: readonly StartingShow[] },
  options: Partial<Pick<PodcastServiceOptions, "faults" | "signIns">> = {},
): Promise<PodcastService> {
  const account = { senderEmailVerified: true, episodes: [] };
  const service = await startPodcastService({
    accounts: [
      { ...account, ...MARLOW, shows: shows.marlow },
      { ...account, ...REYES, shows: shows.reyes ?? [] },
    ],
    processingMs: 0,
    faults: [],
    ...options,
  });
  onTestFinished(() => service.stop());
  return service;
}

function document(output: string, ended: Ended): unknown {
  try {
    return JSON.parse(output);
  } catch (error) {
    throw new Error(`Expected one JSON document, got ${JSON.stringify(ended)}`, { cause: error });
  }
}

function ignoreUnreadInput(error: unknown): void {
  const code = z.object({ code: z.string() }).safeParse(error).data?.code;
  if (code !== "EPIPE" && code !== "EOF" && code !== "ERR_STREAM_PREMATURE_CLOSE") throw error;
}

export async function machine(): Promise<Machine> {
  const root = await mkdtemp(join(tmpdir(), "airwave-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, "work");
  await mkdir(cwd);
  const printed: string[] = [];

  const run: Machine["run"] = async (args, { env = {}, stdin = "" } = {}) => {
    const child = spawn(process.execPath, [PROGRAM, ...args], {
      cwd,
      env: {
        PATH: process.env["PATH"],
        HOME: root,
        AIRWAVE_CONFIG_DIR: join(root, "configuration"),
        ...env,
      },
      stdio: "pipe",
    });
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    const written = pipeline([stdin], child.stdin).catch(ignoreUnreadInput);
    const [stdout, stderr, exitCode] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
      closed,
      written,
    ]);
    printed.push(stdout, stderr);
    return { exitCode, stdout, stderr };
  };

  return {
    run,
    succeeds: async (args, given) => {
      const ended = await run(args, given);
      expect(ended).toMatchObject({ exitCode: 0, stderr: "" });
      return successSchema.parse(document(ended.stdout, ended));
    },
    fails: async (args, given) => {
      const ended = await run(args, given);
      expect(ended.stdout).toBe("");
      expect(ended.exitCode).toBeGreaterThan(0);
      return failureSchema.parse(document(ended.stderr, ended)).error;
    },
    write: async (name, content) => writeFile(join(cwd, name), content),
    printed: () => printed.join("\n"),
  };
}

async function loadUntilAnswered(address: string, signal: AbortSignal): Promise<void> {
  while (!signal.aborted) {
    try {
      await (await fetch(address, { signal })).text();
      return;
    } catch {
      await sleep(RELOAD_MS);
    }
  }
}

function argumentsWithoutProgram(argv: readonly string[] | undefined): readonly string[] {
  if (argv?.[0] !== "airwave")
    throw new Error(`Expected a command of airwave, got ${String(argv)}`);
  return argv.slice(1);
}

/** Signs in as an agent and a person do: it starts, shows the link, the person approves, and it waits for that. */
export async function signIn(
  on: Machine,
  service: PodcastService,
  { args = [], as }: { readonly args?: readonly string[]; readonly as: { readonly token: string } },
): Promise<Success> {
  const started = await on.succeeds(["self", "auth", "login", ...args]);
  const { link } = startedSchema.parse(started.data);
  const address = service.approve(link, as.token);
  const waits = new AbortController();
  const browser = loadUntilAnswered(address, waits.signal);
  try {
    return await on.succeeds(argumentsWithoutProgram(started.next?.argv));
  } finally {
    waits.abort();
    await browser;
  }
}

/** The arguments of the command that a failure tells the caller to run. */
export function advised({ recovery }: Failure): readonly string[] {
  return argumentsWithoutProgram(recovery.argv);
}

const contractSchema = z.object({ execution: z.object({ confirm: z.string() }) });

/**
 * The arguments of `show protect`, with `--yes` when the program asks for it. The brief leaves open whether replacing a
 * password needs a confirmation.
 */
export async function protect(
  on: Machine,
  id: string,
  args: readonly string[],
): Promise<readonly string[]> {
  const { data } = await on.succeeds(["show", "protect", "--schema"]);
  const { confirm } = contractSchema.parse(data).execution;
  return ["show", "protect", id, ...args, ...(confirm === "never" ? [] : ["--yes"])];
}
