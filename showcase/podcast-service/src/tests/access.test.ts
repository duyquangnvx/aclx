import { describe, expect, test } from "vitest";

import { ANA, BEN, createShow, get, problemIn, showIn, start } from "./client.ts";

const TIDE_TABLES = {
  id: "show_tide",
  title: "Tide Tables",
  description: "Life by the sea",
  followerCount: 1200,
  createdAt: "2026-03-01T08:00:00.000Z",
};

const ACCOUNTS = [
  { token: ANA, senderEmailVerified: true, shows: [TIDE_TABLES], episodes: [] },
  { token: BEN, senderEmailVerified: false, shows: [], episodes: [] },
];

describe("access", () => {
  test("a Show from the starting data is read as it was given", async () => {
    const service = await start({ accounts: ACCOUNTS });

    expect(await showIn(await get(service, "/shows/show_tide"))).toEqual(TIDE_TABLES);
  });

  test("a request without a token is a 401 that asks for a bearer token", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await fetch(`${service.url}/shows/show_tide`);

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(await problemIn(response)).toEqual({
      type: "about:blank",
      title: "Unauthorized",
      status: 401,
      detail: "Send the account's token as Authorization: Bearer <token>.",
    });
  });

  test("an unknown token is a 401 and creates nothing", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await createShow(service, undefined, "token-nobody");

    expect(response.status).toBe(401);
    expect(service.writes()).toEqual([]);
  });

  test("another account's Show is a 403", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await get(service, "/shows/show_tide", BEN);

    expect(response.status).toBe(403);
    expect(await problemIn(response)).toMatchObject({ title: "Forbidden", status: 403 });
  });

  test("an ID that no Show has is a 404", async () => {
    const service = await start({ accounts: ACCOUNTS });

    const response = await get(service, "/shows/100%25%20tide");

    expect(response.status).toBe(404);
    expect(await problemIn(response)).toMatchObject({
      status: 404,
      detail: "No Show has the ID 100% tide.",
    });
  });

  test.each(["/episodez", "/shows/", "/shows/show_tide/nothing", "//"])(
    "a path the service does not have is a 404: %s",
    async (path) => {
      const service = await start();

      const response = await get(service, path);

      expect(response.status).toBe(404);
      expect(await problemIn(response)).toMatchObject({ status: 404 });
    },
  );

  test.each([
    ["a missing description", { title: "Tide Tables" }, "description"],
    ["an empty title", { title: "", description: "" }, "title"],
    ["a title that is not text", { title: 7, description: "" }, "title"],
  ])("a Show with %s is a 400 that names the field", async (_, show, field) => {
    const service = await start();

    const response = await createShow(service, show);

    expect(response.status).toBe(400);
    expect((await problemIn(response)).detail).toContain(field);
  });

  test("a body that is not JSON is a 400", async () => {
    const service = await start();

    const response = await fetch(`${service.url}/shows`, {
      method: "POST",
      headers: { authorization: `Bearer ${ANA}` },
      body: '{"title":',
    });

    expect(response.status).toBe(400);
    expect(await problemIn(response)).toMatchObject({ detail: "The body is not JSON." });
  });
});
