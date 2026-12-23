import { describe, expect, test, vi } from "vitest";

import type { PodcastService } from "../index.ts";
import { ANA, get, start } from "./client.ts";
import {
  episodeIn,
  FERRY,
  remove,
  setCover,
  startingEpisode,
  update,
  upload,
} from "./episodes-client.ts";

const HOLD_MS = 1000;
const LONG_HOLD_MS = 60_000;

function show(id: string) {
  return {
    id,
    title: id,
    description: "",
    followerCount: 0,
    createdAt: "2026-03-01T08:00:00.000Z",
  };
}

const ACCOUNTS = [
  {
    token: ANA,
    senderEmailVerified: true,
    shows: [show("show_tide"), show("show_trains")],
    episodes: [startingEpisode({ id: "episode_1" })],
  },
];

const publish = (service: PodcastService) => update(service, "episode_1", { showId: "show_tide" });

const WRITES = [
  { operation: "createEpisode", call: (service) => upload(service), repeated: 201, duplicates: 1 },
  { operation: "updateEpisode", call: publish, repeated: 200, duplicates: 0 },
  {
    operation: "setEpisodeCover",
    call: (service) => setCover(service, "episode_1"),
    repeated: 200,
    duplicates: 0,
  },
  {
    operation: "deleteEpisode",
    call: (service) => remove(service, "episode_1"),
    repeated: 410,
    duplicates: 0,
  },
] as const satisfies readonly {
  operation: string;
  call: (service: PodcastService) => Promise<Response>;
  repeated: number;
  duplicates: number;
}[];

const READS = [
  { operation: "listEpisodes", call: (service) => get(service, "/episodes") },
  { operation: "getEpisode", call: (service) => get(service, "/episodes/episode_1") },
  { operation: "getEpisodeAudio", call: (service) => get(service, "/episodes/episode_1/audio") },
  {
    operation: "getEpisodeTranscript",
    call: (service) => get(service, "/episodes/episode_1/transcript"),
  },
] as const satisfies readonly {
  operation: string;
  call: (service: PodcastService) => Promise<Response>;
}[];

describe.each([...WRITES, ...READS])("a fault that names $operation", ({ operation, call }) => {
  test("hits its first call and leaves the second alone", async () => {
    const service = await start({
      accounts: ACCOUNTS,
      faults: [{ operation, call: 1, kind: "limit-rate", retryAfterSeconds: 7 }],
    });

    const limited = await call(service);
    const writesWhenLimited = service.writes();
    const next = await call(service);

    expect(limited.status).toBe(429);
    expect(writesWhenLimited).toEqual([]);
    expect(next.ok).toBe(true);
  });

  test("can garble its reply", async () => {
    const service = await start({
      accounts: ACCOUNTS,
      faults: [{ operation, call: 1, kind: "garble-reply" }],
    });

    const response = await call(service);

    expect(response.ok).toBe(true);
    expect(await response.bytes()).toEqual(Uint8Array.of(0x00, 0xff, 0xfe, 0x00, 0xff));
  });
});

describe.each(WRITES)("a lost reply to $operation", ({ operation, call, repeated, duplicates }) => {
  test("leaves the write applied, which a repeat shows", async () => {
    const service = await start({
      accounts: ACCOUNTS,
      faults: [{ operation, call: 1, kind: "drop-reply" }],
    });

    await expect(call(service)).rejects.toThrow(TypeError);
    expect(service.writes()).toMatchObject([{ operation }]);

    expect((await call(service)).status).toBe(repeated);
    expect(service.duplicates()).toHaveLength(duplicates);
  });

  test("leaves nothing applied when the request was lost with it", async () => {
    const service = await start({
      accounts: ACCOUNTS,
      faults: [{ operation, call: 1, kind: "drop-request" }],
    });

    await expect(call(service)).rejects.toThrow(TypeError);
    expect(service.writes()).toEqual([]);

    expect((await call(service)).ok).toBe(true);
    expect(service.writes()).toHaveLength(1);
    expect(service.duplicates()).toEqual([]);
  });
});

describe("a held change", () => {
  test("is applied before the hold when the fault says so", async () => {
    const service = await start({
      accounts: ACCOUNTS,
      faults: [
        {
          operation: "deleteEpisode",
          call: 1,
          kind: "hold-reply",
          holdMs: LONG_HOLD_MS,
          apply: "before",
        },
      ],
    });

    const held = Promise.allSettled([remove(service, "episode_1")]);
    await vi.waitFor(() => expect(service.writes()).toHaveLength(1));

    expect((await remove(service, "episode_1")).status).toBe(410);
    await service.stop();
    expect(await held).toMatchObject([{ status: "rejected" }]);
  });

  test("is applied after the hold when the fault says so", async () => {
    const service = await start({
      accounts: ACCOUNTS,
      faults: [
        {
          operation: "updateEpisode",
          call: 1,
          kind: "hold-reply",
          holdMs: HOLD_MS,
          apply: "after",
        },
      ],
    });

    const held = update(service, "episode_1", { title: "Neap tide" });
    const meanwhile = await episodeIn(await get(service, "/episodes/episode_1"));

    expect(meanwhile.title).toBe("Slack water");
    expect((await episodeIn(await held)).title).toBe("Neap tide");
    expect(service.writes()).toHaveLength(1);
  });

  test("cannot move an Episode that was added to another Show during the hold", async () => {
    const service = await start({
      accounts: ACCOUNTS,
      faults: [
        {
          operation: "updateEpisode",
          call: 1,
          kind: "hold-reply",
          holdMs: HOLD_MS,
          apply: "after",
        },
      ],
    });

    const responses = await Promise.all([
      update(service, "episode_1", { showId: "show_tide" }),
      update(service, "episode_1", { showId: "show_trains" }),
    ]);

    const statuses = responses.map((response) => response.status);
    expect(statuses.toSorted((a, b) => a - b)).toEqual([200, 409]);
    expect(service.writes()).toHaveLength(1);
  });
});

describe("new audio", () => {
  test("is processed from when the held upload was applied", async () => {
    const service = await start({
      processingMs: LONG_HOLD_MS,
      faults: [
        {
          operation: "createEpisode",
          call: 1,
          kind: "hold-reply",
          holdMs: HOLD_MS,
          apply: "after",
        },
      ],
    });
    const sentAt = Date.now();

    const episode = await episodeIn(await upload(service));

    expect(episode).toMatchObject({ ...FERRY, audioStatus: "processing" });
    expect(Date.parse(episode.createdAt) - sentAt).toBeGreaterThan(HOLD_MS / 2);
  });
});
