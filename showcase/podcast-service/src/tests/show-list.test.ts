import { describe, expect, test } from "vitest";

import { ANA, BEN, createShow, get, problemIn, showIn, showPageIn, start } from "./client.ts";

function startingShow(id: string, title: string) {
  return { id, title, description: "", followerCount: 0, createdAt: "2026-03-01T08:00:00.000Z" };
}

const ACCOUNTS = [
  {
    token: ANA,
    senderEmailVerified: true,
    shows: [
      startingShow("show_1", "Night Trains"),
      startingShow("show_2", "Tide Tables"),
      startingShow("show_3", "Night Trains"),
      startingShow("show_4", "Night trains"),
      startingShow("show_5", "Night Trains"),
    ],
    episodes: [],
  },
  {
    token: BEN,
    senderEmailVerified: true,
    shows: [startingShow("show_6", "Night Trains")],
    episodes: [],
  },
];

describe("the list of Shows", () => {
  test("is read page by page, oldest first, with a cursor until the last page", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const first = await showPageIn(await get(service, "/shows?limit=2"));
    const second = await showPageIn(
      await get(service, `/shows?limit=3&cursor=${first.nextCursor ?? ""}`),
    );

    expect(first.items.map((show) => show.id)).toEqual(["show_1", "show_2"]);
    expect(first.nextCursor).not.toBeNull();
    expect(second.items.map((show) => show.id)).toEqual(["show_3", "show_4", "show_5"]);
    expect(second.nextCursor).toBeNull();
  });

  test("sorts the starting data by its creation time, and keeps the given order for equal times", async () => {
    const shows = [
      { ...startingShow("show_new", "Night Trains"), createdAt: "2026-03-01T08:00:00.000Z" },
      { ...startingShow("show_b", "Night Trains"), createdAt: "2026-01-01T08:00:00Z" },
      { ...startingShow("show_a", "Night Trains"), createdAt: "2026-01-01T08:00:00.000Z" },
      { ...startingShow("show_old", "Night Trains"), createdAt: "2020-01-01T00:00:00.000Z" },
    ];
    const service = await start({
      accounts: [{ token: ANA, senderEmailVerified: true, shows, episodes: [] }],
    });
    const created = await showIn(await createShow(service));

    const { items } = await showPageIn(await get(service, "/shows"));

    expect(items.map((show) => show.id)).toEqual([
      "show_old",
      "show_b",
      "show_a",
      "show_new",
      created.id,
    ]);
  });

  test("keeps the Shows whose title is exactly the one asked for, across pages", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const first = await showPageIn(await get(service, "/shows?title=Night%20Trains&limit=2"));
    const second = await showPageIn(
      await get(service, `/shows?title=Night%20Trains&limit=2&cursor=${first.nextCursor ?? ""}`),
    );

    expect(first.items.map((show) => show.id)).toEqual(["show_1", "show_3"]);
    expect(second.items.map((show) => show.id)).toEqual(["show_5"]);
    expect(second.nextCursor).toBeNull();
  });

  test("holds a new Show beside an older one with the same title", async () => {
    const service = await start({ accounts: ACCOUNTS });

    await createShow(service, { title: "Tide Tables", description: "Again" });
    const { items } = await showPageIn(await get(service, "/shows?title=Tide%20Tables"));

    expect(items.map((show) => show.description)).toEqual(["", "Again"]);
    expect(new Set(items.map((show) => show.id)).size).toBe(2);
  });

  test("gives 20 Shows when no limit is asked for", async () => {
    const shows = Array.from({ length: 21 }, (_, index) => startingShow(`show_${index}`, "Daily"));
    const service = await start({
      accounts: [{ token: ANA, senderEmailVerified: true, shows, episodes: [] }],
    });

    const page = await showPageIn(await get(service, "/shows"));

    expect(page.items).toHaveLength(20);
    expect(page.nextCursor).not.toBeNull();
  });

  test.each([
    ["limit=0", "limit"],
    ["limit=101", "limit"],
    ["limit=many", "limit"],
    ["cursor=show_6", "cursor"],
    ["titel=Daily", "titel"],
  ])("answers 400 to ?%s and names the parameter", async (query, parameter) => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await get(service, `/shows?${query}`);

    expect(response.status).toBe(400);
    expect((await problemIn(response)).detail).toContain(parameter);
  });
});
