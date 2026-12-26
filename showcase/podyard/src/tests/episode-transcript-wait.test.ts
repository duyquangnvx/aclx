import { EventEmitter, on } from "node:events";
import { readFile } from "node:fs/promises";
import { setImmediate as turn } from "node:timers/promises";

import type { HostView } from "@aclx/core";
import type { TestClient } from "@aclx/core/testing";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";

import createDeps from "../deps.ts";
import type { settings } from "../settings.ts";
import { arrival, CLOSED, HOLD_MS, REFUSED, STOPPED } from "./faults.ts";
import { deleteFerry, FERRY, SUBTITLES, TEXT } from "./ferry.ts";
import { ANA, META, start } from "./start.ts";

const ASKED_AGAIN_AFTER_MS = 2000;

const TRANSCRIPT = "/episodes/episode_ferry/transcript?format=text";
const SECOND_REQUEST = { operation: "getEpisodeTranscript", call: 2 } as const;

const PROCESSING = [{ ...ANA, episodes: [{ ...FERRY, audioStatus: "processing" as const }] }];

type Interrupt = (by: "SIGINT" | "SIGTERM") => void;

interface Options {
  readonly subtitles?: boolean;
  readonly timeout?: string;
  readonly interrupts?: (send: Interrupt) => void;
}

function startWaiting(
  podyard: TestClient,
  { subtitles = false, timeout, interrupts = () => {} }: Options = {},
) {
  let asked = 0;
  const run = new EventEmitter();
  const replies = on(run, "reply handled", { close: ["ended"] });
  const running = podyard
    .run(
      "episode transcript",
      { episode: "episode_ferry", wait: true, subtitles },
      {
        interrupts,
        flags: timeout === undefined ? {} : { timeout },
        deps: (host: HostView<typeof settings>) => {
          const built = createDeps(host);
          if (!("service" in built)) return built;
          const { service } = built;
          return {
            service: {
              ...service,
              read: async (request) => {
                asked += 1;
                const result = await service.read(request);
                setImmediate(() => run.emit("reply handled"));
                return result;
              },
            },
          };
        },
      },
    )
    .finally(() => run.emit("ended"));
  const replyHandled = async (): Promise<void> => {
    const { done = false } = await replies.next();
    if (done) throw new Error("Expected another reply before the Run ended");
  };
  return { running, replyHandled, asked: () => asked };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "performance"],
    fakeNodeBuiltins: true,
  });
  onTestFinished(() => void vi.useRealTimers());
});

describe("episode transcript --wait", () => {
  test("asks every 2 seconds, and returns the text once the audio is ready", async () => {
    const { podyard } = await start({ accounts: PROCESSING, processingMs: 3000 });
    const { running, replyHandled, asked } = startWaiting(podyard);

    await replyHandled();
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS - 1);
    await turn();
    expect(asked()).toBe(1);
    vi.advanceTimersByTime(1);
    await replyHandled();
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS);
    const { envelope, exitCode } = await running;

    expect(envelope).toEqual({ ok: true, data: { transcript: TEXT }, meta: META });
    expect(exitCode).toBe(0);
    expect(asked()).toBe(3);
  });

  test("returns the subtitle file once the audio is ready with --subtitles", async () => {
    const { podyard } = await start({ accounts: PROCESSING, processingMs: 1000 });
    const { running, replyHandled } = startWaiting(podyard, { subtitles: true });

    await replyHandled();
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS);
    const { envelope, exitCode, artifacts } = await running;

    const path: unknown = expect.stringMatching(/[\\/]The-last-ferry-episode_ferry\.vtt$/u);
    const file = { path, mimeType: "text/vtt", size: 216 };
    expect(envelope).toEqual({ ok: true, data: { transcript: file }, meta: META });
    expect(exitCode).toBe(0);
    expect(artifacts).toEqual([file]);
    expect(await readFile(artifacts[0]?.path ?? "", "utf8")).toBe(SUBTITLES);
  });

  test("stops at the limit of --timeout, and a repeat goes on waiting", async () => {
    const { podyard } = await start({ accounts: PROCESSING, processingMs: 8000 });

    const first = startWaiting(podyard, { timeout: "5s" });
    await first.replyHandled();
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS);
    await first.replyHandled();
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS);
    await first.replyHandled();
    vi.advanceTimersByTime(1000);
    const stopped = await first.running;
    const again = startWaiting(podyard, { timeout: "5s" });
    await again.replyHandled();
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS);
    await again.replyHandled();
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS);
    const repeated = await again.running;

    expect(stopped.envelope).toEqual({
      ok: false,
      error: {
        code: "DEADLINE_EXCEEDED",
        message: "The limit of --timeout 5s ran out",
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { timeoutMs: 5000 },
      },
      meta: META,
    });
    expect(stopped.exitCode).toBe(4);
    expect(repeated.envelope).toEqual({ ok: true, data: { transcript: TEXT }, meta: META });
  });

  test("ends at once when it is interrupted between two requests", async () => {
    const { podyard } = await start({ accounts: PROCESSING, processingMs: 60_000 });
    const { promise: interrupt, resolve: interrupts } = Promise.withResolvers<Interrupt>();
    const { running, replyHandled, asked } = startWaiting(podyard, { interrupts });

    await replyHandled();
    (await interrupt)("SIGINT");
    const { envelope, exitCode } = await running;

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "CANCELLED",
        message: "SIGINT interrupted the Run",
        outcome: "not_applied",
        recovery: { strategy: "none" },
        details: { signal: "SIGINT" },
      },
      meta: META,
    });
    expect(exitCode).toBe(130);
    expect(asked()).toBe(1);
  });

  test("stops a request that --timeout cuts off", async () => {
    const { podyard } = await start({
      accounts: PROCESSING,
      processingMs: 60_000,
      faults: [{ ...SECOND_REQUEST, kind: "hold-reply", holdMs: HOLD_MS, apply: "before" }],
    });
    const { running, replyHandled } = startWaiting(podyard, { timeout: "5s" });

    await replyHandled();
    const arrived = arrival("GET", TRANSCRIPT);
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS);
    await arrived;
    vi.advanceTimersByTime(3000);
    const { envelope } = await running;

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "DEADLINE_EXCEEDED",
        message: `The limit of --timeout 5s ran out. ${STOPPED}`,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { timeoutMs: 5000 },
      },
      meta: META,
    });
  });
});

describe("a failure during episode transcript --wait ends the wait", () => {
  test.each([
    ...REFUSED,
    {
      fault: { kind: "drop-reply" },
      code: "UNAVAILABLE",
      message: CLOSED,
      details: { cause: "network" },
    },
  ] as const)("after $fault.kind, as without --wait", async ({ fault, ...failure }) => {
    const { podyard } = await start({
      accounts: PROCESSING,
      processingMs: 60_000,
      faults: [{ ...SECOND_REQUEST, ...fault }],
    });
    const { running, replyHandled, asked } = startWaiting(podyard);

    await replyHandled();
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS);
    const { envelope, exitCode } = await running;

    expect(envelope).toEqual({
      ok: false,
      error: { ...failure, outcome: "not_applied", recovery: { strategy: "retry" } },
      meta: META,
    });
    expect(exitCode).toBe(4);
    expect(asked()).toBe(2);
  });

  test("after a request that is slower than the limit of a single one", async () => {
    const { podyard } = await start({
      accounts: PROCESSING,
      processingMs: 60_000,
      env: { PODYARD_TIMEOUT_MS: "10000" },
      faults: [{ ...SECOND_REQUEST, kind: "hold-reply", holdMs: HOLD_MS, apply: "before" }],
    });
    const { running, replyHandled } = startWaiting(podyard, { timeout: "1h" });

    await replyHandled();
    const arrived = arrival("GET", TRANSCRIPT);
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS);
    await arrived;
    vi.advanceTimersByTime(10_000);
    const { envelope, exitCode } = await running;

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: "The Podcast service did not reply within 10000 ms",
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause: "timeout" },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
  });

  test("after the Episode is deleted", async () => {
    const { service, podyard } = await start({ accounts: PROCESSING, processingMs: 60_000 });
    const { running, replyHandled } = startWaiting(podyard);

    await replyHandled();
    await deleteFerry(service);
    vi.advanceTimersByTime(ASKED_AGAIN_AFTER_MS);
    const { envelope, exitCode } = await running;

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "The Episode episode_ferry is deleted.",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
  });
});
