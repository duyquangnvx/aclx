import { once } from "node:events";
import { type ClientRequest, request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { describe, expect, test, vi } from "vitest";

import type { PodcastService } from "../index.ts";
import { ANA, createShow, get, NIGHT_TRAINS, showIn, start } from "./client.ts";

const HOLD_MS = 150;
const LONG_HOLD_MS = 60_000;
const TIMER_SLACK_MS = 10;

function openCreateShow(service: PodcastService, contentLength: number): ClientRequest {
  const client = request(`${service.url}/shows`, {
    method: "POST",
    headers: { authorization: `Bearer ${ANA}`, "content-length": contentLength },
  });
  client.on("error", () => client.destroy());
  return client;
}

async function createShowAndHangUp(service: PodcastService): Promise<void> {
  const body = JSON.stringify(NIGHT_TRAINS);
  const client = openCreateShow(service, Buffer.byteLength(body));
  client.end(body);
  await once(client, "finish");
  client.destroy();
}

describe("a held reply", () => {
  test("comes after the hold, with the write applied before it", async () => {
    const service = await start({
      faults: [
        { operation: "createShow", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
      ],
    });

    const show = await showIn(await createShow(service));

    expect(Date.now() - Date.parse(show.createdAt)).toBeGreaterThanOrEqual(
      HOLD_MS - TIMER_SLACK_MS,
    );
    expect(service.writes()).toHaveLength(1);
  });

  test("comes after the hold, with the write applied at its end", async () => {
    const service = await start({
      faults: [
        { operation: "createShow", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply: "after" },
      ],
    });
    const sentAt = Date.now();

    const show = await showIn(await createShow(service));

    expect(Date.parse(show.createdAt) - sentAt).toBeGreaterThanOrEqual(HOLD_MS - TIMER_SLACK_MS);
    expect(service.writes()).toHaveLength(1);
  });

  test("leaves the write applied when the caller stops waiting", async () => {
    const service = await start({
      faults: [
        {
          operation: "createShow",
          call: 1,
          kind: "hold-reply",
          holdMs: LONG_HOLD_MS,
          apply: "before",
        },
      ],
    });

    await createShowAndHangUp(service);

    await vi.waitFor(() => expect(service.writes()).toHaveLength(1));
  });

  test("applies the write after the hold even though the caller stopped waiting", async () => {
    const service = await start({
      faults: [
        { operation: "createShow", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply: "after" },
      ],
    });

    await createShowAndHangUp(service);
    expect(service.writes()).toEqual([]);

    await vi.waitFor(() => expect(service.writes()).toHaveLength(1), { timeout: 4000 });
  });

  test("delays a read", async () => {
    const service = await start({
      faults: [
        { operation: "listShows", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
      ],
    });
    const sentAt = Date.now();

    const response = await get(service, "/shows");

    expect(response.status).toBe(200);
    expect(Date.now() - sentAt).toBeGreaterThanOrEqual(HOLD_MS - TIMER_SLACK_MS);
  });
});

describe("stopping the service", () => {
  test("ends a held request at once, and what it had not applied stays unapplied", async () => {
    const service = await start({
      faults: [
        { operation: "createShow", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply: "after" },
      ],
    });
    await createShowAndHangUp(service);
    await get(service, "/shows");

    await service.stop();
    await delay(HOLD_MS * 2);

    expect(service.writes()).toEqual([]);
    await expect(get(service, "/shows")).rejects.toThrow(TypeError);
  });
});

describe("a caller that hangs up in the middle of its request", () => {
  test("changes nothing and leaves the service running", async () => {
    const service = await start();
    const client = openCreateShow(service, 1000);
    await new Promise<void>((resolve) => {
      client.write('{"title":', () => resolve());
    });
    client.destroy();

    expect((await get(service, "/shows")).status).toBe(200);
    expect(service.writes()).toEqual([]);
  });
});
