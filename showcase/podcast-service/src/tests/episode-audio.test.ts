import { describe, expect, test, vi } from "vitest";

import { ANA, get, problemIn, start } from "./client.ts";
import { episodeIn, startingEpisode, upload } from "./episodes-client.ts";

const PROCESSING_MS = 200;
const NEVER_READY_MS = 60_000;
const CI_WAIT_MS = 4000;

describe("new audio", () => {
  test("is processing for the time given at start and then ready", async () => {
    const service = await start({ processingMs: PROCESSING_MS });
    const sentAt = performance.now();
    const { id } = await episodeIn(await upload(service));

    await vi.waitFor(
      async () => {
        const episode = await episodeIn(await get(service, `/episodes/${id}`));
        expect(episode.audioStatus).toBe("ready");
      },
      { timeout: CI_WAIT_MS },
    );

    expect(performance.now() - sentAt).toBeGreaterThanOrEqual(PROCESSING_MS);
    expect((await get(service, `/episodes/${id}/transcript`)).status).toBe(200);
  });

  test("has no transcript while it is processing, in either format", async () => {
    const service = await start({ processingMs: NEVER_READY_MS });
    const { id } = await episodeIn(await upload(service));

    const text = await get(service, `/episodes/${id}/transcript`);
    const subtitles = await get(service, `/episodes/${id}/transcript?format=vtt`);

    expect(text.status).toBe(409);
    expect((await problemIn(text)).detail).toContain("processed");
    expect(subtitles.status).toBe(409);
  });
});

describe("audio from the starting data", () => {
  test("is ready at once or still processing, as it was given", async () => {
    const service = await start({
      processingMs: NEVER_READY_MS,
      accounts: [
        {
          token: ANA,
          senderEmailVerified: true,
          shows: [],
          episodes: [
            startingEpisode({ id: "episode_ready", audioStatus: "ready" }),
            startingEpisode({ id: "episode_processing", audioStatus: "processing" }),
          ],
        },
      ],
    });

    expect((await get(service, "/episodes/episode_ready/transcript")).status).toBe(200);
    expect((await get(service, "/episodes/episode_processing/transcript")).status).toBe(409);
    expect((await episodeIn(await get(service, "/episodes/episode_processing"))).audioStatus).toBe(
      "processing",
    );
  });
});

describe("a transcript", () => {
  const READY = {
    accounts: [
      {
        token: ANA,
        senderEmailVerified: true,
        shows: [],
        episodes: [startingEpisode({ id: "episode_1" })],
      },
    ],
  };

  test("is text unless a format is asked for", async () => {
    const service = await start(READY);

    const response = await get(service, "/episodes/episode_1/transcript");
    const same = await get(service, "/episodes/episode_1/transcript?format=text");

    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const text = await response.text();
    expect(text).toMatch(/^Welcome back\./u);
    expect(text).not.toContain("-->");
    expect(await same.text()).toBe(text);
  });

  test("is a WebVTT file with timed cues when asked for", async () => {
    const service = await start(READY);

    const response = await get(service, "/episodes/episode_1/transcript?format=vtt");

    expect(response.headers.get("content-type")).toBe("text/vtt; charset=utf-8");
    expect(await response.text()).toMatch(
      /^WEBVTT\n\n00:00:00\.000 --> 00:00:04\.000\nWelcome back\./u,
    );
  });

  test("in a format the service does not have is a 400", async () => {
    const service = await start(READY);

    const response = await get(service, "/episodes/episode_1/transcript?format=srt");

    expect(response.status).toBe(400);
    expect((await problemIn(response)).detail).toContain("format");
  });
});
