import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { describe, expect, onTestFinished, test, vi } from "vitest";
import { z } from "zod";

import { deleteFerry, FERRY, WITH_FERRY } from "./ferry.ts";
import { ANA, META, start, TOKEN } from "./start.ts";
import { startStandIn } from "./stand-in.ts";

const TEXT =
  "Welcome back. Thank you for listening.\nToday we take our time with one story.\nThat is all for now. Until next time.\n";
const SUBTITLES = `WEBVTT

00:00:00.000 --> 00:00:04.000
Welcome back. Thank you for listening.

00:00:04.000 --> 00:00:09.000
Today we take our time with one story.

00:00:09.000 --> 00:00:13.000
That is all for now. Until next time.
`;

const fileSchema = z.object({ data: z.object({ transcript: z.object({ path: z.string() }) }) });

describe("episode transcript", () => {
  test("returns the transcript as text", async () => {
    const { podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode, artifacts } = await podyard.run("episode transcript", {
      episode: "episode_ferry",
    });

    expect(envelope).toEqual({ ok: true, data: { transcript: TEXT }, meta: META });
    expect(exitCode).toBe(0);
    expect(artifacts).toEqual([]);
  });

  test("keeps the transcript in a WebVTT file with --subtitles", async () => {
    const { podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode, artifacts } = await podyard.run("episode transcript", {
      episode: "episode_ferry",
      subtitles: true,
    });

    const path: unknown = expect.stringMatching(
      /[\\/]\.podyard[\\/]artifacts[\\/].+[\\/]The-last-ferry-episode_ferry\.vtt$/u,
    );
    const file = { path, mimeType: "text/vtt", size: 216 };
    expect(envelope).toEqual({ ok: true, data: { transcript: file }, meta: META });
    expect(exitCode).toBe(0);
    expect(artifacts).toEqual([file]);
    expect(await readFile(fileSchema.parse(envelope).data.transcript.path, "utf8")).toBe(SUBTITLES);
  });

  test.each([
    { title: 'Q&A: "Why?" <live> 1/2 \\ * |', name: "Q-A-Why-live-1-2-episode_ferry.vtt" },
    { title: "Nachtzüge, 夜の船 🚢", name: "Nachtzüge-夜の船-episode_ferry.vtt" },
    { title: "CON", name: "CON-episode_ferry.vtt" },
    { title: "../../etc", name: "etc-episode_ferry.vtt" },
    { title: "...", name: "episode_ferry.vtt" },
    { title: "-rf\t\u0000\u007f\ud800", name: "rf-episode_ferry.vtt" },
    { title: "船".repeat(300), name: `${"船".repeat(50)}-episode_ferry.vtt` },
  ])("names the subtitle file $name, which every system takes", async ({ title, name }) => {
    const { podyard } = await start({
      accounts: [{ ...ANA, episodes: [{ ...FERRY, title }] }],
    });

    const { envelope } = await podyard.run("episode transcript", {
      episode: "episode_ferry",
      subtitles: true,
    });

    expect(basename(fileSchema.parse(envelope).data.transcript.path)).toBe(name);
  });

  test.each([{ subtitles: false }, { subtitles: true }])(
    "advises a retry while the audio is processing, and succeeds once it is ready ($subtitles)",
    async ({ subtitles }) => {
      vi.useFakeTimers({ toFake: ["performance"] });
      onTestFinished(() => void vi.useRealTimers());
      const { podyard } = await start({
        accounts: [{ ...ANA, episodes: [{ ...FERRY, audioStatus: "processing" }] }],
        processingMs: 60_000,
      });
      const call = { episode: "episode_ferry", subtitles };

      const early = await podyard.run("episode transcript", call);
      vi.advanceTimersByTime(60_000);
      const later = await podyard.run("episode transcript", call);

      expect(early.envelope).toEqual({
        ok: false,
        error: {
          code: "CONFLICT",
          message:
            "The audio of the Episode episode_ferry is still being processed, so it has no transcript yet",
          outcome: "not_applied",
          recovery: { strategy: "retry" },
        },
        meta: META,
      });
      expect(early.exitCode).toBe(1);
      expect(later.exitCode).toBe(0);
    },
  );

  test("fails for a long transcript instead of returning it as a file", async () => {
    const text = "All the way across the water. ".repeat(1000);
    const { podyard } = await start();
    const url = await startStandIn((_request, response) => {
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(text);
    });

    const { envelope, exitCode, artifacts } = await podyard.run(
      "episode transcript",
      { episode: "episode_ferry" },
      { env: { PODYARD_URL: url, PODYARD_TOKEN: TOKEN } },
    );

    expect(envelope).toMatchObject({ ok: false, error: { code: "OUTPUT_LIMIT_EXCEEDED" } });
    expect(exitCode).toBe(2);
    const [kept] = artifacts;
    if (kept === undefined) throw new Error("Expected the whole result to be kept");
    expect(JSON.parse(await readFile(kept.path, "utf8"))).toMatchObject({
      data: { transcript: text },
    });
  });

  test("fails as INTERNAL when the text cannot be read", async () => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation: "getEpisodeTranscript", call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("episode transcript", {
      episode: "episode_ferry",
    });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in episode transcript",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
  });

  test("fails as INTERNAL when the subtitles it got are not WebVTT", async () => {
    const { podyard } = await start();
    const { audio: _, ...ferry } = FERRY;
    const url = await startStandIn(({ url: path = "" }, response) => {
      const isTranscript = path.includes("/transcript");
      response.end(isTranscript ? "Welcome back." : JSON.stringify({ ...ferry, status: "draft" }));
    });

    const { envelope, exitCode, artifacts } = await podyard.run(
      "episode transcript",
      { episode: "episode_ferry", subtitles: true },
      { env: { PODYARD_URL: url, PODYARD_TOKEN: TOKEN } },
    );

    expect(envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(exitCode).toBe(5);
    expect(artifacts).toEqual([]);
  });

  test("fails as not found for an ID that no Episode has", async () => {
    const { podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode } = await podyard.run("episode transcript", {
      episode: "episode_none",
    });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "No Episode has the ID episode_none.",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
  });

  test("fails as not found for a deleted Episode", async () => {
    const { service, podyard } = await start({ accounts: WITH_FERRY });
    await deleteFerry(service);

    const { envelope, exitCode } = await podyard.run("episode transcript", {
      episode: "episode_ferry",
    });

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

  test("fails without permission for an Episode of another account", async () => {
    const { podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode } = await podyard.run("episode transcript", {
      episode: "episode_ben",
    });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "PERMISSION_DENIED",
        message: "The Episode episode_ben belongs to another account.",
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
  });
});

describe.each([
  { step: "the transcript", operation: "getEpisodeTranscript" },
  { step: "the lookup of the title", operation: "getEpisode" },
] as const)("episode transcript --subtitles when $step goes wrong", ({ operation }) => {
  const CALL = { episode: "episode_ferry", subtitles: true };

  test.each(["drop-reply", "drop-request"] as const)("advises a retry after %s", async (kind) => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation, call: 1, kind }],
    });

    const { envelope, exitCode, artifacts } = await podyard.run("episode transcript", CALL);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: "The connection to the Podcast service closed before its reply arrived",
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause: "network" },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
    expect(artifacts).toEqual([]);
  });

  test("advises a retry after a timeout", async () => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      env: { PODYARD_TIMEOUT_MS: "300" },
      faults: [{ operation, call: 1, kind: "hold-reply", holdMs: 60_000, apply: "before" }],
    });

    const { envelope, exitCode, artifacts } = await podyard.run("episode transcript", CALL);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: "The Podcast service did not reply within 300 ms",
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause: "timeout" },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
    expect(artifacts).toEqual([]);
  });

  test("fails as INTERNAL when it cannot read the reply", async () => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation, call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode, artifacts } = await podyard.run("episode transcript", CALL);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in episode transcript",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
    expect(artifacts).toEqual([]);
  });

  test("passes on the time to wait when the service limits the rate", async () => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation, call: 1, kind: "limit-rate", retryAfterSeconds: 7 }],
    });

    const { envelope, exitCode, artifacts } = await podyard.run("episode transcript", CALL);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "RATE_LIMITED",
        message: "The Podcast service is limiting requests and did not carry this one out",
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { retryAfterMs: 7000 },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
    expect(artifacts).toEqual([]);
  });

  test("advises a retry when the service is unavailable", async () => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation, call: 1, kind: "be-unavailable" }],
    });

    const { envelope, exitCode, artifacts } = await podyard.run("episode transcript", CALL);

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: "The Podcast service cannot answer now and did not carry the request out",
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause: "upstream" },
      },
      meta: META,
    });
    expect(exitCode).toBe(4);
    expect(artifacts).toEqual([]);
  });
});
