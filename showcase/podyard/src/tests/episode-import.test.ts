import { appendFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { assertFail, assertOk } from "@aclx/core/testing";
import { describe, expect, onTestFinished, test } from "vitest";
import { z } from "zod";

import { META, start, TOKEN } from "./start.ts";
import { startStandIn } from "./stand-in.ts";

const TIMEOUT_MS = 2000;
const HOLD_MS = 60_000;
const SLOW_TEST_MS = 15_000;

const MP3_FRAME = [0xff, 0xfb, 0x90, 0x64];
const EMPTY_ID3_TAG = [0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0];

async function folderWith(files: Readonly<Record<string, Uint8Array | string>>): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "podyard-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  for (const [name, content] of Object.entries(files)) await writeFile(join(folder, name), content);
  return folder;
}

const THREE = {
  episodes: ["The last ferry", "Slack water", "Night crossing"].map((title) => ({
    title,
    description: "Recorded at sea",
    audio: "ferry.mp3",
  })),
};

const FERRY_DRAFT = {
  id: "episode_ferry",
  title: "The last ferry",
  description: "Recorded at sea",
  status: "draft",
  showId: null,
  hasCover: false,
  audioStatus: "processing",
  createdAt: "2026-04-02T06:30:00.000Z",
};

async function startWithFerry(
  options: Parameters<typeof start>[0],
): Promise<Awaited<ReturnType<typeof start>> & { readonly cwd: string }> {
  const cwd = await folderWith({ "ferry.mp3": Uint8Array.of(...EMPTY_ID3_TAG, ...MP3_FRAME) });
  return { ...(await start(options)), cwd };
}

const draftsSchema = z.object({ items: z.array(z.object({ title: z.string() })) });

async function draftTitles(url: string): Promise<readonly string[]> {
  const headers = { authorization: `Bearer ${TOKEN}` };
  const response = await fetch(`${url}/episodes?status=draft`, { headers });
  return draftsSchema.parse(await response.json()).items.map(({ title }) => title);
}

describe("episode import", () => {
  test("creates a Draft for each item and returns them in order", async () => {
    const cwd = await folderWith({
      "ferry.mp3": Uint8Array.of(...EMPTY_ID3_TAG, ...MP3_FRAME, 0x0d, 0x0a, 0x2d, 0x2d, 0x00),
      "slack.bin": Uint8Array.of(...MP3_FRAME, 0x00, 0xff),
    });
    const { service, podyard } = await start();

    const { envelope, exitCode } = await podyard.run(
      "episode import",
      {
        episodes: [
          {
            title: 'The "last" ferry',
            description: 'One night\r\nat the "harbour"\n--part\ttab & 100% ü',
            audio: "ferry.mp3",
          },
          { title: "Slack water", description: "", audio: join(cwd, "slack.bin") },
        ],
      },
      { cwd },
    );

    const [ferry, slack] = service.writes();
    expect(service.writes()).toEqual([
      {
        operation: "createEpisode",
        token: TOKEN,
        id: expect.any(String) as unknown,
        content: {
          title: 'The "last" ferry',
          description: 'One night\r\nat the "harbour"\n--part\ttab & 100% ü',
          audioSha256: "2422878a736950c257dcf45599de2a37d37cb93e63a7d65fdabe70764ab2cd21",
        },
      },
      {
        operation: "createEpisode",
        token: TOKEN,
        id: expect.any(String) as unknown,
        content: {
          title: "Slack water",
          description: "",
          audioSha256: "0b6bae3a01006da8e12013ef485c53a69abf8a1ca977abdc21550b89672d6126",
        },
      },
    ]);
    const draft = {
      status: "draft",
      showId: null,
      hasCover: false,
      audioStatus: "ready",
      createdAt: expect.any(String) as unknown,
    };
    expect(envelope).toEqual({
      ok: true,
      data: {
        episodes: [
          {
            id: ferry?.id,
            title: 'The "last" ferry',
            description: 'One night\r\nat the "harbour"\n--part\ttab & 100% ü',
            ...draft,
          },
          { id: slack?.id, title: "Slack water", description: "", ...draft },
        ],
      },
      meta: META,
    });
    expect(exitCode).toBe(0);
  });

  test("takes the audio of one item from stdin", async () => {
    const cwd = await folderWith({
      "episodes.json": JSON.stringify({
        episodes: [{ title: "Slack water", description: "", audio: "-" }],
      }),
    });
    const { service, podyard } = await start();

    const { exitCode } = await podyard.run(["episode", "import", "--input", "episodes.json"], {
      cwd,
      stdin: Uint8Array.of(...MP3_FRAME, 0x00, 0xff),
    });

    expect(exitCode).toBe(0);
    expect(service.writes()).toMatchObject([
      {
        content: {
          title: "Slack water",
          audioSha256: "0b6bae3a01006da8e12013ef485c53a69abf8a1ca977abdc21550b89672d6126",
        },
      },
    ]);
  });

  test("rejects the whole import before any request, naming each item with a bad path", async () => {
    const cwd = await folderWith({
      "ferry.mp3": Uint8Array.of(...EMPTY_ID3_TAG, ...MP3_FRAME),
      "wave.mp3": "RIFF\u0024\u0000\u0000\u0000WAVEfmt ",
      "aac.mp3": Uint8Array.of(0xff, 0xf1, 0x50, 0x80),
      "empty.mp3": "",
    });
    const { service, podyard } = await start();

    const { envelope, exitCode } = await podyard.run(
      "episode import",
      {
        episodes: ["ferry.mp3", "wave.mp3", "aac.mp3", "empty.mp3", "none.mp3", "."].map(
          (audio) => ({ title: "Slack water", description: "", audio }),
        ),
      },
      { cwd },
    );

    const notMp3 = "it starts with neither an ID3 tag nor an MPEG Layer III frame";
    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "Invalid input for episode import",
        outcome: "not_started",
        recovery: { strategy: "correct_input" },
        issues: [
          {
            path: ["episodes", 1, "audio"],
            kind: "unresolvable",
            message: `--episodes at episodes.1.audio: Expected an MP3 file at ${join(cwd, "wave.mp3")}, but ${notMp3}`,
          },
          {
            path: ["episodes", 2, "audio"],
            kind: "unresolvable",
            message: `--episodes at episodes.2.audio: Expected an MP3 file at ${join(cwd, "aac.mp3")}, but ${notMp3}`,
          },
          {
            path: ["episodes", 3, "audio"],
            kind: "unresolvable",
            message: `--episodes at episodes.3.audio: Expected an MP3 file at ${join(cwd, "empty.mp3")}, but ${notMp3}`,
          },
          {
            path: ["episodes", 4, "audio"],
            kind: "unresolvable",
            message: `--episodes at episodes.4.audio: Expected a readable file at ${join(cwd, "none.mp3")} (ENOENT)`,
          },
          {
            path: ["episodes", 5, "audio"],
            kind: "unresolvable",
            message: `--episodes at episodes.5.audio: Expected a readable file at ${cwd} (EISDIR)`,
          },
        ],
      },
      meta: META,
    });
    expect(exitCode).toBe(2);
    expect(service.writes()).toEqual([]);
  });
});

const LOST =
  "The connection to the Podcast service closed before its reply arrived, so the request may or may not have been carried out";
const TIMED_OUT =
  "The Podcast service did not reply within 2000 ms, so the request may or may not have been carried out";
const LIMITED = "The Podcast service is limiting requests and did not carry this one out";
const CANNOT_ANSWER = "The Podcast service cannot answer now and did not carry the request out";

const UNCERTAIN_FAULTS = [
  { fault: { kind: "drop-reply" }, applied: 1, reason: LOST, cause: "network" },
  { fault: { kind: "drop-request" }, applied: 0, reason: LOST, cause: "network" },
  {
    fault: { kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
    applied: 1,
    reason: TIMED_OUT,
    cause: "timeout",
  },
  {
    fault: { kind: "hold-reply", holdMs: HOLD_MS, apply: "after" },
    applied: 0,
    reason: TIMED_OUT,
    cause: "timeout",
  },
] as const;

const REFUSING_FAULTS = [
  {
    fault: { kind: "limit-rate", retryAfterSeconds: 7 },
    code: "RATE_LIMITED",
    reason: LIMITED,
    details: { retryAfterMs: 7000 },
  },
  {
    fault: { kind: "be-unavailable" },
    code: "UNAVAILABLE",
    reason: CANNOT_ANSWER,
    details: { cause: "upstream" },
  },
] as const;

const env = { PODYARD_TIMEOUT_MS: String(TIMEOUT_MS) };

describe("episode import when its first item fails", () => {
  test.for(UNCERTAIN_FAULTS)(
    "fails as unknown after $fault, with $applied applied",
    { timeout: SLOW_TEST_MS },
    async ({ fault, applied, reason, cause }) => {
      const { service, podyard, cwd } = await startWithFerry({
        env,
        faults: [{ operation: "createEpisode", call: 1, ...fault }],
      });

      const { envelope, exitCode } = await podyard.run("episode import", THREE, { cwd });

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: `${reason}. episodes.0 ("The last ferry") may or may not have been created. Not tried: episodes.1, episodes.2. Look for episodes.0 among the account's Drafts, then import again only what was not created`,
          outcome: "unknown",
          recovery: { strategy: "reconcile" },
          details: { cause },
        },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toHaveLength(applied);
    },
  );

  test.for(REFUSING_FAULTS)(
    "fails as not applied after $fault, and may be repeated as it is",
    async ({ fault, code, reason, details }) => {
      const { service, podyard, cwd } = await startWithFerry({
        faults: [{ operation: "createEpisode", call: 1, ...fault }],
      });

      const { envelope, exitCode } = await podyard.run("episode import", THREE, { cwd });

      expect(envelope).toEqual({
        ok: false,
        error: {
          code,
          message: `${reason}. episodes.0 ("The last ferry") was not created. Not tried: episodes.1, episodes.2`,
          outcome: "not_applied",
          recovery: { strategy: "retry" },
          details,
        },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toEqual([]);
    },
  );
});

test("episode import fails as not applied when the service refuses the connection", async () => {
  const { service, podyard, cwd } = await startWithFerry({});
  await service.stop();

  const { envelope, exitCode } = await podyard.run("episode import", THREE, { cwd });

  expect(envelope).toEqual({
    ok: false,
    error: {
      code: "UNAVAILABLE",
      message: `Cannot connect to the Podcast service at ${service.url}. episodes.0 ("The last ferry") was not created. Not tried: episodes.1, episodes.2`,
      outcome: "not_applied",
      recovery: { strategy: "retry" },
      details: { cause: "network" },
    },
    meta: META,
  });
  expect(exitCode).toBe(4);
});

describe("episode import when a later item fails", () => {
  test.for(UNCERTAIN_FAULTS)(
    "fails as partial and says that the item is uncertain after $fault, with $applied applied",
    { timeout: SLOW_TEST_MS },
    async ({ fault, applied, reason, cause }) => {
      const { service, podyard, cwd } = await startWithFerry({
        env,
        faults: [{ operation: "createEpisode", call: 2, ...fault }],
      });

      const { envelope, exitCode } = await podyard.run("episode import", THREE, { cwd });

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: `${reason}. Created: episodes.0 as ${service.writes()[0]?.id}. episodes.1 ("Slack water") may or may not have been created. Not tried: episodes.2. Look for episodes.1 among the account's Drafts, then import again only what was not created`,
          outcome: "partial",
          recovery: { strategy: "reconcile" },
          details: { cause },
        },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toHaveLength(1 + applied);
    },
  );

  test.for(REFUSING_FAULTS)(
    "fails as partial and says that the item was not created after $fault",
    async ({ fault, code, reason, details }) => {
      const { service, podyard, cwd } = await startWithFerry({
        faults: [{ operation: "createEpisode", call: 3, ...fault }],
      });

      const { envelope, exitCode } = await podyard.run("episode import", THREE, { cwd });

      const [first, second] = service.writes();
      expect(envelope).toEqual({
        ok: false,
        error: {
          code,
          message: `${reason}. Created: episodes.0 as ${first?.id}, episodes.1 as ${second?.id}. episodes.2 ("Night crossing") was not created. Import again only what was not created`,
          outcome: "partial",
          recovery: { strategy: "reconcile" },
          details,
        },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toHaveLength(2);
    },
  );

  test("fails as partial when the service stops accepting the token", async () => {
    const cwd = await folderWith({ "ferry.mp3": Uint8Array.of(...MP3_FRAME) });
    let uploads = 0;
    const url = await startStandIn((request, response) => {
      request.resume().on("end", () => {
        uploads += 1;
        response.writeHead(uploads === 1 ? 201 : 401);
        response.end(JSON.stringify(FERRY_DRAFT));
      });
    });
    const { podyard } = await start({ env: { PODYARD_URL: url } });

    const { envelope, exitCode } = await podyard.run("episode import", THREE, { cwd });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "AUTH_REQUIRED",
        message:
          'The Podcast service does not accept the token in PODYARD_TOKEN. Ask the user for a valid one. Created: episodes.0 as episode_ferry. episodes.1 ("Slack water") was not created. Not tried: episodes.2. Import again only what was not created',
        outcome: "partial",
        recovery: { strategy: "reconcile" },
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
  });
});

describe("episode import when it cannot read a reply", () => {
  test.each([
    { item: "the first item", call: 1 },
    { item: "a later item", call: 2 },
  ])("fails as INTERNAL and unknown on $item", async ({ call }) => {
    const { service, podyard, cwd } = await startWithFerry({
      faults: [{ operation: "createEpisode", call, kind: "garble-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("episode import", THREE, { cwd });

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in episode import",
        outcome: "unknown",
        recovery: { strategy: "reconcile" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
    expect(service.writes()).toHaveLength(call);
  });
});

describe("episode import when a file changes while the import runs", () => {
  test("fails as INTERNAL and does not blame the connection", async () => {
    const cwd = await folderWith({ "ferry.mp3": Uint8Array.of(...MP3_FRAME) });
    const url = await startStandIn((request, response) => {
      request.resume().on("end", () => {
        appendFileSync(join(cwd, "ferry.mp3"), "more");
        response.writeHead(201).end(JSON.stringify(FERRY_DRAFT));
      });
    });
    const { podyard } = await start({ env: { PODYARD_URL: url } });

    const { envelope, thrown } = await podyard.run("episode import", THREE, { cwd });

    expect(envelope).toMatchObject({ ok: false, error: { code: "INTERNAL", outcome: "unknown" } });
    expect(String(thrown)).toBe("Error: Cannot read a part of the request while sending it");
  });
});

describe("importing again what the failure says was not created", () => {
  test.each(["drop-reply", "drop-request"] as const)(
    "creates each of five Episodes once after $kind on the third",
    async (kind) => {
      const { service, podyard, cwd } = await startWithFerry({
        faults: [{ operation: "createEpisode", call: 3, kind }],
      });
      const titles = ["One", "Two", "Three", "Four", "Five"];
      const episodes = titles.map((title) => ({ title, description: "", audio: "ferry.mp3" }));
      const failed = await podyard.run("episode import", { episodes }, { cwd });
      assertFail(failed, "UNAVAILABLE");
      const { message } = failed.envelope.error;

      const uncertain = /episodes\.(?<index>\d+) \(".*"\) may or may not/u.exec(message);
      const notTried = /Not tried: (?<items>[^ ]+(?:, [^ ]+)*)\. /u.exec(message);
      const drafts = await draftTitles(service.url);
      const again = [
        uncertain?.groups?.["index"] ?? "",
        ...(notTried?.groups?.["items"] ?? "").replaceAll("episodes.", "").split(", "),
      ].flatMap((index) => episodes.slice(Number(index), Number(index) + 1));
      const rest = again.filter(({ title }) => !drafts.includes(title));
      assertOk(await podyard.run("episode import", { episodes: rest }, { cwd }));

      expect(rest.map(({ title }) => title)).toEqual(
        kind === "drop-reply" ? ["Four", "Five"] : ["Three", "Four", "Five"],
      );
      expect(service.writes().map(({ content }) => content["title"])).toEqual(titles);
      expect(service.duplicates()).toEqual([]);
    },
  );
});
