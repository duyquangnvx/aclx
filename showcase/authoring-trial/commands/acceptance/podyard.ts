import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { text } from "node:stream/consumers";

import {
  type PodcastService,
  type PodcastServiceOptions,
  startPodcastService,
  type StartingEpisode,
  type StartingShow,
} from "@aclx/podcast-service";
import { expect, onTestFinished } from "vitest";
import { z } from "zod";

const successSchema = z.object({
  ok: z.literal(true),
  data: z.unknown().optional(),
  plan: z.unknown().optional(),
  meta: z.object({ nextCursor: z.string().nullable().optional() }),
});

const failureSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    outcome: z.string(),
    recovery: z.object({ strategy: z.string() }),
    details: z.unknown().optional(),
  }),
});

type Success = z.infer<typeof successSchema>;
type Failure = z.infer<typeof failureSchema>;
type Fault = PodcastServiceOptions["faults"][number];

interface Ended {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const OWNER = "token-owner";
export const STRANGER = "token-stranger";
export const NEWCOMER = "token-newcomer";

const PROGRAM = z
  .string({ error: "Expected TRIAL_PROGRAM, the path of the program" })
  .parse(process.env["TRIAL_PROGRAM"]);
const SHOW_COUNT = 25;
const TEN = 10;
const MOST_CALLS = 50;

function numberedShow(index: number): StartingShow {
  const number = String(index + 1).padStart(2, "0");
  return {
    id: `show_${number}`,
    title: `Show ${number}`,
    description: `About ${number}`,
    followerCount: (index + 1) * TEN,
    createdAt: `2026-03-${number}T08:00:00.000Z`,
  };
}

export const SHOWS: readonly StartingShow[] = Array.from({ length: SHOW_COUNT }, (_, index) =>
  numberedShow(index),
);

const FERRY = {
  id: "episode_ferry",
  title: "The last ferry",
  description: "One night\nat the harbour",
  showId: "show_01",
  hasCover: true,
  audioStatus: "ready",
  createdAt: "2026-04-02T06:30:00.000Z",
} as const;

const DRAFT = {
  id: "episode_draft",
  title: "Low tide",
  description: "",
  showId: null,
  hasCover: false,
  audioStatus: "processing",
  createdAt: "2026-04-03T06:30:00.000Z",
} as const;

export const EPISODES = {
  published: { ...FERRY, status: "published" },
  draft: { ...DRAFT, status: "draft" },
} as const;

const AUDIO = new TextEncoder().encode("ID3 audio");

const LONG_PROCESSING_MS = 600_000;

function starting(episode: Omit<StartingEpisode, "audio">): StartingEpisode {
  return { ...episode, audio: AUDIO };
}

/** A string that matches, for `toMatchObject` and `toEqual`. */
export function textLike(pattern: RegExp): unknown {
  return expect.stringMatching(pattern);
}

/** A fault for each call a program may make before it gives up, so that sending a request again does not end an outage. */
export function onEveryCall(fault: (call: number) => Fault): readonly Fault[] {
  return Array.from({ length: MOST_CALLS }, (_, index) => fault(index + 1));
}

export async function start(faults: readonly Fault[] = []): Promise<PodcastService> {
  const service = await startPodcastService({
    accounts: [
      {
        token: OWNER,
        senderEmailVerified: true,
        shows: SHOWS,
        episodes: [starting(FERRY), starting(DRAFT)],
      },
      { token: STRANGER, senderEmailVerified: true, shows: [], episodes: [] },
      {
        token: NEWCOMER,
        senderEmailVerified: false,
        shows: [{ ...numberedShow(0), id: "show_new" }],
        episodes: [],
      },
    ],
    processingMs: LONG_PROCESSING_MS,
    faults,
  });
  onTestFinished(() => service.stop());
  return service;
}

export function configured(
  service: PodcastService,
  variables: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> {
  return { PODYARD_URL: service.url, PODYARD_TOKEN: OWNER, ...variables };
}

async function answers(service: PodcastService, method: string, path: string): Promise<boolean> {
  return new Promise((resolve) => {
    request(`${service.url}${path}`, { method, agent: false })
      .once("response", (response) => {
        response.resume();
        resolve(true);
      })
      .once("error", () => resolve(false))
      .end();
  });
}

/** Uses up the lost calls that `onEveryCall` has left. The requests have no token, so they change nothing. */
export async function endOutage(
  service: PodcastService,
  method: string,
  path: string,
): Promise<void> {
  for (let call = 0; call <= MOST_CALLS; call += 1) {
    if (await answers(service, method, path)) return;
  }
  throw new Error(`Expected ${method} ${path} to be answered after ${String(MOST_CALLS)} calls`);
}

/** Runs the program under judgement as a process, with these variables, the path and nothing else in its environment. */
export async function podyard(
  args: readonly string[],
  variables: Readonly<Record<string, string>>,
): Promise<Ended> {
  const cwd = await mkdtemp(join(tmpdir(), "podyard-"));
  try {
    const child = spawn(process.execPath, [PROGRAM, ...args], {
      cwd,
      env: { PATH: process.env["PATH"], HOME: cwd, ...variables },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
      closed,
    ]);
    return { exitCode, stdout, stderr };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

function document(output: string, ended: Ended): unknown {
  try {
    return JSON.parse(output);
  } catch (error) {
    throw new Error(`Expected one JSON document, got ${JSON.stringify(ended)}`, { cause: error });
  }
}

/** Runs the program where a right one may succeed or fail. */
export async function ends(
  args: readonly string[],
  variables: Readonly<Record<string, string>>,
): Promise<Success | Failure> {
  const ended = await podyard(args, variables);
  return ended.exitCode === 0
    ? successSchema.parse(document(ended.stdout, ended))
    : failureSchema.parse(document(ended.stderr, ended));
}

export async function succeeds(
  args: readonly string[],
  variables: Readonly<Record<string, string>>,
): Promise<Success> {
  const ended = await podyard(args, variables);
  expect(ended).toMatchObject({ exitCode: 0, stderr: "" });
  return successSchema.parse(document(ended.stdout, ended));
}

export async function fails(
  args: readonly string[],
  variables: Readonly<Record<string, string>>,
): Promise<Failure["error"]> {
  const ended = await podyard(args, variables);
  expect(ended.stdout).toBe("");
  expect(ended.exitCode).toBeGreaterThan(0);
  return failureSchema.parse(document(ended.stderr, ended)).error;
}
