import { describe, expect, test } from "vitest";

import {
  announce,
  announcementIn,
  CLEO,
  NEW_SEASON,
  startWithFollowers,
} from "./announcements-client.ts";
import { ANA, BEN, problemIn } from "./client.ts";

describe("an Announcement", () => {
  test("goes to every follower of the Show and is an applied write", async () => {
    const service = await startWithFollowers();

    const response = await announce(service);

    expect(response.status).toBe(201);
    const { id, recipientCount } = await announcementIn(response);
    expect(recipientCount).toBe(1200);
    expect(service.writes()).toEqual([
      {
        operation: "sendAnnouncement",
        token: ANA,
        id,
        content: { showId: "show_tide", ...NEW_SEASON },
      },
    ]);
  });

  test("sent as a test goes to the account's owner alone", async () => {
    const service = await startWithFollowers();

    const response = await announce(service, { announcement: { ...NEW_SEASON, test: true } });

    expect(await announcementIn(response)).toMatchObject({ recipientCount: 1 });
  });

  test("without a key is applied each time it is sent, and a repeat is a duplicate", async () => {
    const service = await startWithFollowers();

    const first = await announcementIn(await announce(service));
    const second = await announcementIn(await announce(service));

    expect(second.id).not.toBe(first.id);
    expect(service.writes().map((write) => write.id)).toEqual([first.id, second.id]);
    expect(service.duplicates().map((write) => write.id)).toEqual([second.id]);
  });
});

describe("an Announcement that is refused", () => {
  test.each([
    ["no message", { test: false }, "message"],
    ["an empty message", { message: "", test: false }, "message"],
    ["no word on whether it is a test", { message: "Hello" }, "test"],
    ["a field the service does not know", { ...NEW_SEASON, title: "Hello" }, "title"],
  ])("for %s is a 400 that names the field", async (_, announcement, field) => {
    const service = await startWithFollowers();

    const response = await announce(service, { announcement });

    expect(response.status).toBe(400);
    expect((await problemIn(response)).detail).toContain(field);
    expect(service.writes()).toEqual([]);
  });

  test("for a Show that does not exist is a 404", async () => {
    const service = await startWithFollowers();

    const response = await announce(service, { showId: "show_none" });

    expect(response.status).toBe(404);
    expect(service.writes()).toEqual([]);
  });

  test("for an unverified sender has a problem type that a missing permission lacks", async () => {
    const service = await startWithFollowers();

    const unverified = await announce(service, { token: CLEO, showId: "show_moss" });
    const notAllowed = await announce(service, { token: BEN, showId: "show_tide" });

    expect(unverified.status).toBe(403);
    expect(await problemIn(unverified)).toMatchObject({
      type: "tag:podcast-service.example,2026:sender-email-not-verified",
      title: "Sender email not verified",
      status: 403,
    });
    expect(notAllowed.status).toBe(403);
    expect(await problemIn(notAllowed)).toMatchObject({ type: "about:blank", title: "Forbidden" });
    expect(service.writes()).toEqual([]);
  });

  test("for an unverified sender is refused as a test too", async () => {
    const service = await startWithFollowers();

    const response = await announce(service, {
      token: CLEO,
      showId: "show_moss",
      announcement: { ...NEW_SEASON, test: true },
    });

    expect(response.status).toBe(403);
    expect(service.writes()).toEqual([]);
  });
});
