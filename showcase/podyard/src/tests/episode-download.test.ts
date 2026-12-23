import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { assertOk } from "@aclx/core/testing";
import { describe, expect, onTestFinished, test } from "vitest";

import { deleteFerry, FERRY, FERRY_AUDIO, WITH_FERRY } from "./ferry.ts";
import { ANA, META, start, TOKEN } from "./start.ts";
import { startStandIn } from "./stand-in.ts";

async function createFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "podyard-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return folder;
}

async function startServerThatStopsHalfway(body: Uint8Array): Promise<string> {
  return startStandIn((_request, response) => {
    response.writeHead(200, { "content-type": "audio/mpeg", "content-length": body.length });
    response.write(body.subarray(0, body.length / 2), () => response.destroy());
  });
}

describe("episode download", () => {
  test("keeps the audio in an Artifact", async () => {
    const { podyard } = await start({ accounts: WITH_FERRY });

    const result = await podyard.run("episode download", { episode: "episode_ferry" });

    assertOk(result);
    const { envelope, exitCode, artifacts } = result;
    expect(envelope).toEqual({
      ok: true,
      data: {
        path: expect.stringMatching(/[\\/]\.podyard[\\/]artifacts[\\/]/u) as unknown,
        mimeType: "audio/mpeg",
        size: FERRY_AUDIO.length,
      },
      meta: META,
    });
    expect(exitCode).toBe(0);
    expect(artifacts).toEqual([envelope.data]);
    expect(new Uint8Array(await readFile(envelope.data.path))).toEqual(FERRY_AUDIO);
  });

  test("writes the audio to the caller's path instead with --output", async () => {
    const folder = await createFolder();
    const { podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode, artifacts } = await podyard.run(
      ["episode", "download", "episode_ferry", "--output", "ferry.mp3"],
      { cwd: folder },
    );

    expect(envelope).toEqual({
      ok: true,
      data: {
        path: join(folder, "ferry.mp3"),
        mimeType: "audio/mpeg",
        size: FERRY_AUDIO.length,
      },
      meta: META,
    });
    expect(exitCode).toBe(0);
    expect(artifacts).toEqual([]);
    expect(await readdir(folder)).toEqual(["ferry.mp3"]);
    expect(new Uint8Array(await readFile(join(folder, "ferry.mp3")))).toEqual(FERRY_AUDIO);
  });

  test("takes an MP3 file that has no ID3 tag", async () => {
    const audio = Uint8Array.of(0xff, 0xfb, 0x90, 0x00);
    const { podyard } = await start({
      accounts: [{ ...ANA, episodes: [{ ...FERRY, audio }] }],
    });

    const { envelope } = await podyard.run("episode download", { episode: "episode_ferry" });

    expect(envelope).toMatchObject({ ok: true, data: { mimeType: "audio/mpeg", size: 4 } });
  });

  test("fails as not found for an ID that no Episode has", async () => {
    const { podyard } = await start({ accounts: WITH_FERRY });

    const { envelope, exitCode } = await podyard.run("episode download", {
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

    const { envelope, exitCode } = await podyard.run("episode download", {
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

    const { envelope, exitCode } = await podyard.run("episode download", {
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

  test.each([
    { to: "an Artifact", flags: [] },
    { to: "the caller's path", flags: ["--output", "ferry.mp3"] },
  ])("leaves no file when the connection is lost partway to $to", async ({ flags }) => {
    const folder = await createFolder();
    const { podyard } = await start();
    const url = await startServerThatStopsHalfway(FERRY_AUDIO);

    const { envelope, exitCode, artifacts } = await podyard.run(
      ["episode", "download", "episode_ferry", ...flags],
      { cwd: folder, env: { PODYARD_URL: url, PODYARD_TOKEN: TOKEN } },
    );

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
    expect(await readdir(folder)).toEqual([]);
  });

  test("keeps the file at the caller's path when the connection is lost partway", async () => {
    const folder = await createFolder();
    await writeFile(join(folder, "ferry.mp3"), "an earlier download");
    const { podyard } = await start();
    const url = await startServerThatStopsHalfway(FERRY_AUDIO);

    const { exitCode } = await podyard.run(
      ["episode", "download", "episode_ferry", "--output", "ferry.mp3"],
      { cwd: folder, env: { PODYARD_URL: url, PODYARD_TOKEN: TOKEN } },
    );

    expect(exitCode).toBe(4);
    expect(await readdir(folder)).toEqual(["ferry.mp3"]);
    expect(await readFile(join(folder, "ferry.mp3"), "utf8")).toBe("an earlier download");
  });

  test("fails as INTERNAL when what it got is not an MP3 file", async () => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation: "getEpisodeAudio", call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode, artifacts } = await podyard.run("episode download", {
      episode: "episode_ferry",
    });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in episode download",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
    expect(artifacts).toEqual([]);
  });

  test.each(["drop-reply", "drop-request"] as const)("advises a retry after %s", async (kind) => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation: "getEpisodeAudio", call: 1, kind }],
    });

    const { envelope, exitCode } = await podyard.run("episode download", {
      episode: "episode_ferry",
    });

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
  });

  test("advises a retry after a timeout", async () => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      env: { PODYARD_TIMEOUT_MS: "300" },
      faults: [
        {
          operation: "getEpisodeAudio",
          call: 1,
          kind: "hold-reply",
          holdMs: 60_000,
          apply: "before",
        },
      ],
    });

    const { envelope, exitCode } = await podyard.run("episode download", {
      episode: "episode_ferry",
    });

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
  });

  test("passes on the time to wait when the service limits the rate", async () => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation: "getEpisodeAudio", call: 1, kind: "limit-rate", retryAfterSeconds: 7 }],
    });

    const { envelope, exitCode } = await podyard.run("episode download", {
      episode: "episode_ferry",
    });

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
  });

  test("advises a retry when the service is unavailable", async () => {
    const { podyard } = await start({
      accounts: WITH_FERRY,
      faults: [{ operation: "getEpisodeAudio", call: 1, kind: "be-unavailable" }],
    });

    const { envelope, exitCode } = await podyard.run("episode download", {
      episode: "episode_ferry",
    });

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
  });
});
