import { describe, expect, test } from "vitest";

import type { PodcastService } from "../index.ts";
import { ANA, BEN, get, problemIn, showIn, start } from "./client.ts";

const TIDE_TABLES = {
  id: "show_tide",
  title: "Tide Tables",
  description: "Life by the sea",
  followerCount: 1200,
  createdAt: "2026-03-01T08:00:00.000Z",
};

const ACCOUNTS = [
  { token: ANA, senderEmailVerified: true, shows: [TIDE_TABLES], episodes: [] },
  { token: BEN, senderEmailVerified: true, shows: [], episodes: [] },
];

const PASSWORD = "high water at noon";

function protect(
  service: PodcastService,
  { token = ANA, showId = "show_tide", body = { password: PASSWORD } as unknown },
): Promise<Response> {
  return fetch(`${service.url}/shows/${showId}/listener-password`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("a listener password", () => {
  test("is set on a Show, is an applied write each time, and is in no reply", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const first = await protect(service, {});
    const second = await protect(service, { body: { password: "low water at six" } });

    expect(first.status).toBe(200);
    expect(await showIn(first)).toEqual(TIDE_TABLES);
    expect(await showIn(second)).toEqual(TIDE_TABLES);
    expect(await showIn(await get(service, "/shows/show_tide"))).toEqual(TIDE_TABLES);
    expect(service.writes()).toEqual([
      {
        operation: "setListenerPassword",
        token: ANA,
        id: "show_tide",
        content: { password: PASSWORD },
      },
      {
        operation: "setListenerPassword",
        token: ANA,
        id: "show_tide",
        content: { password: "low water at six" },
      },
    ]);
    expect(service.duplicates()).toEqual([]);
  });

  test("shorter than 8 characters is a 400 that does not repeat it", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await protect(service, { body: { password: "tide-7" } });

    expect(response.status).toBe(400);
    const { detail } = await problemIn(response);
    expect(detail).toContain("password");
    expect(detail).not.toContain("tide-7");
    expect(service.writes()).toEqual([]);
  });

  test.each([
    ["does not exist", { showId: "show_none" }, 404],
    ["belongs to another account", { token: BEN }, 403],
  ])("for a Show that %s is refused", async (_, request, status) => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await protect(service, request);

    expect(response.status).toBe(status);
    expect(service.writes()).toEqual([]);
  });
});
