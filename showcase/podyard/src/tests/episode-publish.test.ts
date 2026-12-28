import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { assertFail, assertOk } from "@aclx/core/testing";
import { describe, expect, onTestFinished, test, vi } from "vitest";

import { ACCOUNTS, coverFile, jpegCover, recording, temporaryFolder } from "./episodes.ts";
import { META, start, TOKEN } from "./start.ts";

describe("episode publish", () => {
  test("uploads the audio, sets the cover, adds the Episode to the Show and names the command that asks about its audio while it is processing", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS, processingMs: 60_000 });

    const { envelope, exitCode } = await podyard.run("episode publish", {
      ...(await recording()),
      cover: await jpegCover(1400, 1400),
      show: "show_tide",
    });

    const id = service.writes()[0]?.id;
    expect(envelope).toEqual({
      ok: true,
      data: {
        id,
        title: "Night crossing",
        description: "Recorded at sea",
        status: "published",
        showId: "show_tide",
        hasCover: true,
        audioStatus: "processing",
        createdAt: expect.any(String) as unknown,
      },
      next: {
        command: `podyard episode get ${id}`,
        argv: ["podyard", "episode", "get", id],
      },
      meta: META,
    });
    expect(exitCode).toBe(0);
    expect(service.writes()).toEqual([
      {
        operation: "createEpisode",
        token: TOKEN,
        id,
        content: {
          title: "Night crossing",
          description: "Recorded at sea",
          audioSha256: expect.any(String) as unknown,
        },
      },
      {
        operation: "setEpisodeCover",
        token: TOKEN,
        id,
        content: { coverSha256: expect.any(String) as unknown },
      },
      { operation: "updateEpisode", token: TOKEN, id, content: { showId: "show_tide" } },
    ]);
  });

  test("names a command that reports the audio as ready once it is", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    onTestFinished(() => void vi.useRealTimers());
    const { podyard } = await start({ accounts: ACCOUNTS, processingMs: 60_000 });

    const published = await podyard.run("episode publish", {
      ...(await recording()),
      show: "show_tide",
    });
    assertOk(published);
    vi.advanceTimersByTime(60_000);
    const asked = await podyard.run(published.envelope.next?.argv.slice(1) ?? []);

    expect(asked.envelope).toMatchObject({
      ok: true,
      data: { id: published.envelope.data.id, audioStatus: "ready" },
    });
  });

  test("names no command when the audio is ready", async () => {
    const { podyard } = await start({ accounts: ACCOUNTS, processingMs: 0 });

    const published = await podyard.run("episode publish", {
      ...(await recording()),
      show: "show_tide",
    });

    assertOk(published);
    expect(published.envelope.data.audioStatus).toBe("ready");
    expect(published.envelope).not.toHaveProperty("next");
  });

  test("publishes without a cover when none is given, and says so", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope } = await podyard.run("episode publish", {
      ...(await recording()),
      show: "show_tide",
    });

    expect(envelope).toMatchObject({
      ok: true,
      data: { status: "published", hasCover: false },
      meta: META,
    });
    expect(service.writes().map(({ operation }) => operation)).toEqual([
      "createEpisode",
      "updateEpisode",
    ]);
  });

  test("is applied and keeps the result in a file when its description is too long to print", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });
    const description = "Between the tides. ".repeat(1000);

    const published = await podyard.run("episode publish", {
      ...(await recording()),
      description,
      show: "show_tide",
    });

    assertFail(published, "OUTPUT_LIMIT_EXCEEDED");
    const { outcome, recovery, details } = published.envelope.error;
    expect({ outcome, recovery }).toEqual({ outcome: "applied", recovery: { strategy: "none" } });
    expect(JSON.parse(await readFile(details.envelope.path, "utf8"))).toMatchObject({
      ok: true,
      data: { id: service.writes()[0]?.id, status: "published", showId: "show_tide", description },
    });
    expect(service.writes()).toHaveLength(2);
  });

  test.each([
    { size: "one pixel", cover: coverFile, width: 1, height: 1 },
    { size: "too narrow", cover: async () => jpegCover(1399, 1400), width: 1399, height: 1400 },
    { size: "too low", cover: async () => jpegCover(1400, 1399), width: 1400, height: 1399 },
  ])("warns about a cover that is $size and still publishes", async ({ cover, width, height }) => {
    const { podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, exitCode } = await podyard.run("episode publish", {
      ...(await recording()),
      cover: await cover(),
      show: "show_tide",
    });

    expect(envelope).toMatchObject({
      ok: true,
      data: { status: "published", hasCover: true },
      meta: {
        warnings: [
          {
            message: `The cover is ${width} x ${height} pixels, smaller than the recommended 1400 x 1400`,
          },
        ],
      },
    });
    expect(exitCode).toBe(0);
  });
});

describe("episode publish --dry-run", () => {
  test("lists every step it would take and applies nothing", async () => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, exitCode } = await podyard.run(
      "episode publish",
      { ...(await recording()), cover: await jpegCover(1400, 1400), show: "show_tide" },
      { flags: { dryRun: true } },
    );

    expect(envelope).toEqual({
      ok: true,
      plan: {
        show: { id: "show_tide", title: "Tide Tables" },
        steps: ["upload the audio", "set the cover", "add the Episode to the Show"],
      },
      meta: META,
    });
    expect(exitCode).toBe(0);
    expect(service.writes()).toEqual([]);
  });

  test("leaves the cover out of the steps when none is given", async () => {
    const { podyard } = await start({ accounts: ACCOUNTS });

    const { envelope } = await podyard.run(
      "episode publish",
      { ...(await recording()), show: "show_tide" },
      { flags: { dryRun: true } },
    );

    expect(envelope).toMatchObject({
      ok: true,
      plan: { steps: ["upload the audio", "add the Episode to the Show"] },
    });
  });
});

describe.each([
  { run: "a real run", flags: {} },
  { run: "a dry run", flags: { dryRun: true } },
])("episode publish in $run", ({ flags }) => {
  test.each([
    {
      problem: "a Show that does not exist",
      show: "show_none",
      code: "NOT_FOUND",
      message: "No Show has the ID show_none.",
      strategy: "none",
      exit: 1,
    },
    {
      problem: "a Show of another account",
      show: "show_ben",
      code: "PERMISSION_DENIED",
      message: "The Show show_ben belongs to another account.",
      strategy: "manual",
      exit: 3,
    },
  ])("leaves no Draft for $problem", async ({ show, code, message, strategy, exit }) => {
    const { service, podyard } = await start({ accounts: ACCOUNTS });

    const { envelope, exitCode } = await podyard.run(
      "episode publish",
      { ...(await recording()), cover: await jpegCover(1400, 1400), show },
      { flags },
    );

    expect(envelope).toEqual({
      ok: false,
      error: { code, message, outcome: "not_applied", recovery: { strategy } },
      meta: META,
    });
    expect(exitCode).toBe(exit);
    expect(service.writes()).toEqual([]);
  });

  test("fails as not signed in when the service rejects the token", async () => {
    const { service, podyard } = await start({
      accounts: ACCOUNTS,
      env: { PODYARD_TOKEN: "token-old" },
    });

    const { envelope, exitCode } = await podyard.run(
      "episode publish",
      { ...(await recording()), show: "show_tide" },
      { flags },
    );

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "AUTH_REQUIRED",
        message:
          "The Podcast service does not accept the credentials of this request (status 401). The token came from PODYARD_TOKEN, so ask the user to set that variable to another one",
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
    expect(service.writes()).toEqual([]);
  });
});

test("episode publish rejects audio that is not an MP3 and a cover that is not an image before any request", async () => {
  const folder = await temporaryFolder();
  const audio = join(folder, "wave.mp3");
  const cover = join(folder, "cover.png");
  await writeFile(audio, "RIFF\u0024\u0000\u0000\u0000WAVEfmt ");
  await writeFile(cover, "not an image");
  const { service, podyard } = await start({ accounts: ACCOUNTS });
  await service.stop();

  const { envelope, exitCode } = await podyard.run("episode publish", {
    title: "Night crossing",
    description: "",
    audio,
    cover,
    show: "show_tide",
  });

  expect(envelope).toEqual({
    ok: false,
    error: {
      code: "INVALID_INPUT",
      message: "Invalid input for episode publish",
      outcome: "not_started",
      recovery: { strategy: "correct_input" },
      issues: [
        {
          path: ["audio"],
          kind: "unresolvable",
          message: `argument <audio>: Expected an MP3 file at ${audio}, but it starts with neither an ID3 tag nor an MPEG Layer III frame`,
        },
        {
          path: ["cover"],
          kind: "unresolvable",
          message: `--cover: Expected a PNG or JPEG image at ${cover}`,
        },
      ],
    },
    meta: META,
  });
  expect(exitCode).toBe(2);
});
