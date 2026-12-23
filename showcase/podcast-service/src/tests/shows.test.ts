import { describe, expect, test } from "vitest";

import { createShow, get, NIGHT_TRAINS, showIn, start } from "./client.ts";

describe("Shows", () => {
  test("a created Show can be read by its ID", async () => {
    const service = await start();

    const created = await createShow(service);
    const show = await showIn(created);
    const read = await get(service, `/shows/${show.id}`);

    expect(created.status).toBe(201);
    expect(show).toMatchObject({ ...NIGHT_TRAINS, followerCount: 0 });
    expect(read.status).toBe(200);
    expect(await showIn(read)).toEqual(show);
  });
});
