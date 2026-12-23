import { describe, expect, test } from "vitest";

import { ANA, BEN, createShow, get, NIGHT_TRAINS, showIn, start } from "./client.ts";

const TIDE_TABLES = { title: "Tide Tables", description: "Life by the sea" };

describe("applied writes", () => {
  test("are listed in order, with what each created", async () => {
    const service = await start();

    const trains = await showIn(await createShow(service));
    const tides = await showIn(await createShow(service, TIDE_TABLES, BEN));

    expect(service.writes()).toEqual([
      { operation: "createShow", token: ANA, id: trains.id, content: NIGHT_TRAINS },
      { operation: "createShow", token: BEN, id: tides.id, content: TIDE_TABLES },
    ]);
  });

  test("leave out reads and requests that were refused", async () => {
    const service = await start();

    await get(service, "/shows");
    await createShow(service, { title: "" });
    await createShow(service, NIGHT_TRAINS, "token-nobody");

    expect(service.writes()).toEqual([]);
  });
});

describe("duplicates", () => {
  test("are the Shows created with the content of an earlier one in the same account", async () => {
    const service = await start();

    await createShow(service);
    await createShow(service, TIDE_TABLES);
    const second = await showIn(await createShow(service));
    const third = await showIn(await createShow(service));

    expect(service.duplicates().map((write) => write.id)).toEqual([second.id, third.id]);
  });

  test("do not count the same content in another account", async () => {
    const service = await start();

    await createShow(service, NIGHT_TRAINS, ANA);
    await createShow(service, NIGHT_TRAINS, BEN);

    expect(service.writes()).toHaveLength(2);
    expect(service.duplicates()).toEqual([]);
  });

  test("do not count a Show with the same title and another description", async () => {
    const service = await start();

    await createShow(service);
    await createShow(service, { ...NIGHT_TRAINS, description: "Season two" });

    expect(service.duplicates()).toEqual([]);
  });

  test("do not count a Show that repeats one from the starting data", async () => {
    const show = {
      id: "show_1",
      ...NIGHT_TRAINS,
      followerCount: 0,
      createdAt: "2026-03-01T08:00:00.000Z",
    };
    const service = await start({
      accounts: [{ token: ANA, senderEmailVerified: true, shows: [show], episodes: [] }],
    });

    await createShow(service);

    expect(service.duplicates()).toEqual([]);
  });
});
