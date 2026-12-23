import { expect, test } from "vitest";

import { configured, fails, SHOWS, start, STRANGER, succeeds } from "./podyard.ts";

const PAGE = 20;

test("lists the first 20 Shows, oldest first, with all five fields", async () => {
  const service = await start();

  const { data, meta } = await succeeds(["show", "list"], configured(service));

  expect(data).toEqual(SHOWS.slice(0, PAGE));
  expect(meta.nextCursor).toEqual(expect.any(String));
});

test("goes on from where a page ended", async () => {
  const service = await start();
  const first = await succeeds(["show", "list"], configured(service));

  const { data, meta } = await succeeds(
    ["show", "list", "--cursor", first.meta.nextCursor ?? ""],
    configured(service),
  );

  expect(data).toEqual(SHOWS.slice(PAGE));
  expect(meta.nextCursor).toBeNull();
});

test("takes the number of Shows on a page", async () => {
  const service = await start();

  const { data } = await succeeds(["show", "list", "--limit", "2"], configured(service));

  expect(data).toEqual(SHOWS.slice(0, 2));
});

test("takes 100 Shows on a page and refuses 101", async () => {
  const service = await start();

  const { data } = await succeeds(["show", "list", "--limit", "100"], configured(service));
  const refused = await fails(["show", "list", "--limit", "101"], configured(service));

  expect(data).toEqual(SHOWS);
  expect(refused.code).toBe("INVALID_INPUT");
});

test("reads all pages in one call", async () => {
  const service = await start();

  const { data } = await succeeds(["show", "list", "--all"], configured(service));

  expect(data).toEqual(SHOWS);
});

test("keeps only the fields the caller asks for", async () => {
  const service = await start();

  const { data } = await succeeds(
    ["show", "list", "--limit", "2", "--fields", "id,followerCount"],
    configured(service),
  );

  expect(data).toEqual([
    { id: "show_01", followerCount: 10 },
    { id: "show_02", followerCount: 20 },
  ]);
});

test("lists nothing for an account without Shows", async () => {
  const service = await start();

  const { data, meta } = await succeeds(
    ["show", "list"],
    configured(service, { PODYARD_TOKEN: STRANGER }),
  );

  expect(data).toEqual([]);
  expect(meta.nextCursor).toBeNull();
});
