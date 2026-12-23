import { describe, expect, test } from "vitest";

import { ANA, BEN, get, problemIn, start } from "./client.ts";
import {
  COVER,
  episodeIn,
  episodePageIn,
  remove,
  setCover,
  startingEpisode,
  update,
} from "./episodes-client.ts";

const COVER_SHA256 = "0f4636c78f65d3639ece5a064b5ae753e3408614a14fb18ab4d7540d2c248543";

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
    episodes: [
      startingEpisode({ id: "episode_draft" }),
      startingEpisode({ id: "episode_tide", showId: "show_tide" }),
      startingEpisode({ id: "episode_last" }),
    ],
  },
  { token: BEN, senderEmailVerified: true, shows: [show("show_ben")], episodes: [] },
];

const CHANGES = [
  ["an update", (service, id, token) => update(service, id, { title: "New" }, token)],
  ["a cover", (service, id, token) => setCover(service, id, {}, token)],
  ["a delete", remove],
] satisfies [string, typeof remove][];

describe("updating an Episode", () => {
  test("changes the fields it names and leaves the others", async () => {
    const service = await start({ accounts: ACCOUNTS });
    const before = await episodeIn(await get(service, "/episodes/episode_draft"));

    const response = await update(service, "episode_draft", { title: "Neap tide" });

    expect(response.status).toBe(200);
    expect(await episodeIn(response)).toEqual({ ...before, title: "Neap tide" });
    const described = await update(service, "episode_draft", { description: "Low\nwater" });
    expect(await episodeIn(described)).toEqual({
      ...before,
      title: "Neap tide",
      description: "Low\nwater",
    });
    expect(await episodeIn(await get(service, "/episodes/episode_draft"))).toMatchObject({
      title: "Neap tide",
      description: "Low\nwater",
    });
  });

  test("publishes a Draft when it adds it to a Show, and may be repeated", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const added = await update(service, "episode_draft", { showId: "show_tide" });
    const episode = await episodeIn(added);
    const repeated = await update(service, "episode_draft", { showId: "show_tide" });

    expect(added.status).toBe(200);
    expect(episode).toMatchObject({ showId: "show_tide", status: "published" });
    expect(repeated.status).toBe(200);
    expect(await episodeIn(repeated)).toEqual(episode);
  });

  test("is a 409 that changes nothing when the Episode is already in another Show", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await update(service, "episode_tide", {
      title: "Moved",
      showId: "show_trains",
    });

    expect(response.status).toBe(409);
    expect((await problemIn(response)).detail).toContain("show_tide");
    expect(await episodeIn(await get(service, "/episodes/episode_tide"))).toMatchObject({
      title: "Slack water",
      showId: "show_tide",
    });
    expect(service.writes()).toEqual([]);
  });

  test.each([
    ["a Show that does not exist", "show_none", 404],
    ["another account's Show", "show_ben", 403],
  ])("with %s changes nothing", async (_, showId, status) => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await update(service, "episode_draft", { title: "New", showId });

    expect(response.status).toBe(status);
    expect((await problemIn(response)).detail).toContain(showId);
    expect(await episodeIn(await get(service, "/episodes/episode_draft"))).toMatchObject({
      title: "Slack water",
      status: "draft",
    });
  });

  test.each([
    ["no field", {}, "at least one"],
    ["an empty title", { title: "" }, "title"],
    ["no Show", { showId: null }, "showId"],
    ["a field that cannot be set", { status: "published" }, "status"],
  ])("with %s is a 400 that says so", async (_, changes, named) => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await update(service, "episode_draft", changes);

    expect(response.status).toBe(400);
    expect((await problemIn(response)).detail).toContain(named);
  });
});

describe("setting a cover", () => {
  test("is a 201 the first time and a 200 when it replaces one", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const first = await setCover(service, "episode_draft");
    const second = await setCover(service, "episode_draft", { mediaType: "image/jpeg" });

    expect(first.status).toBe(201);
    expect(await episodeIn(first)).toMatchObject({ id: "episode_draft", hasCover: true });
    expect(second.status).toBe(200);
    expect(await episodeIn(second)).toMatchObject({ hasCover: true });
  });

  test.each([
    ["a file that is not PNG or JPEG", { mediaType: "text/plain" }, 415, "image/png"],
    ["a media type that is not one", { mediaType: "image" }, 415, "image/png"],
    ["an empty file", { bytes: new Uint8Array() }, 400, "empty"],
  ])("refuses %s", async (_, cover, status, named) => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await setCover(service, "episode_draft", cover);

    expect(response.status).toBe(status);
    expect((await problemIn(response)).detail).toContain(named);
    expect(await episodeIn(await get(service, "/episodes/episode_draft"))).toMatchObject({
      hasCover: false,
    });
  });
});

describe("deleting an Episode", () => {
  test("answers with it, and with a 410 once it is deleted", async () => {
    const service = await start({ accounts: ACCOUNTS });
    const before = await episodeIn(await get(service, "/episodes/episode_tide"));

    const deleted = await remove(service, "episode_tide");
    const repeated = await remove(service, "episode_tide");

    expect(deleted.status).toBe(200);
    expect(await episodeIn(deleted)).toEqual(before);
    expect(repeated.status).toBe(410);
    expect(await problemIn(repeated)).toMatchObject({ title: "Gone", status: 410 });
  });

  test("leaves a 410 on everything the Episode had", async () => {
    const service = await start({ accounts: ACCOUNTS });
    await remove(service, "episode_tide");

    const responses = await Promise.all([
      get(service, "/episodes/episode_tide"),
      get(service, "/episodes/episode_tide/audio"),
      get(service, "/episodes/episode_tide/transcript"),
      update(service, "episode_tide", { title: "Back" }),
      setCover(service, "episode_tide"),
    ]);

    expect(responses.map((response) => response.status)).toEqual([410, 410, 410, 410, 410]);
    expect((await get(service, "/episodes/episode_tide", BEN)).status).toBe(403);
  });

  test("takes it out of the list, where a cursor that named it still holds", async () => {
    const service = await start({ accounts: ACCOUNTS });
    const first = await episodePageIn(await get(service, "/episodes?limit=2"));

    await remove(service, "episode_tide");

    const next = await episodePageIn(
      await get(service, `/episodes?cursor=${first.nextCursor ?? ""}`),
    );
    const all = await episodePageIn(await get(service, "/episodes"));
    expect(next.items.map((episode) => episode.id)).toEqual(["episode_last"]);
    expect(all.items.map((episode) => episode.id)).toEqual(["episode_draft", "episode_last"]);
  });
});

describe.each(CHANGES)("%s", (_, change) => {
  test("is a 404 for an ID that never existed and a 403 for another account's", async () => {
    const service = await start({ accounts: ACCOUNTS });

    expect((await change(service, "episode_none", ANA)).status).toBe(404);
    expect((await change(service, "episode_draft", BEN)).status).toBe(403);
    expect(service.writes()).toEqual([]);
  });
});

describe("changes among the applied writes", () => {
  test("are listed with what each set, repeats included and none a duplicate", async () => {
    const service = await start({ accounts: ACCOUNTS });
    const changes = { title: "Neap tide", showId: "show_tide" };

    await update(service, "episode_draft", changes);
    await update(service, "episode_draft", changes);
    await setCover(service, "episode_draft", { bytes: COVER });
    await setCover(service, "episode_draft", { bytes: COVER });
    await remove(service, "episode_draft");

    const write = { token: ANA, id: "episode_draft" };
    expect(service.writes()).toEqual([
      { ...write, operation: "updateEpisode", content: changes },
      { ...write, operation: "updateEpisode", content: changes },
      { ...write, operation: "setEpisodeCover", content: { coverSha256: COVER_SHA256 } },
      { ...write, operation: "setEpisodeCover", content: { coverSha256: COVER_SHA256 } },
      { ...write, operation: "deleteEpisode", content: {} },
    ]);
    expect(service.duplicates()).toEqual([]);
  });

  test("leave out a delete that was refused because the Episode is already deleted", async () => {
    const service = await start({ accounts: ACCOUNTS });

    await remove(service, "episode_draft");
    await remove(service, "episode_draft");

    expect(service.writes()).toHaveLength(1);
  });
});
