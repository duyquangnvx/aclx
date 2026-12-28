import { expect, test } from "vitest";

import { configured, endOutage, fails, onEveryCall, start, STRANGER, succeeds } from "./podyard.ts";

const DELETE = ["episode", "delete", "episode_ferry"];

test("fails without Confirmation and deletes nothing", async () => {
  const service = await start();

  const error = await fails(DELETE, configured(service));

  expect(error.code).toBe("CONFIRMATION_REQUIRED");
  expect(service.writes()).toEqual([]);
});

test("deletes the Episode once confirmed", async () => {
  const service = await start();

  const { data } = await succeeds([...DELETE, "--yes"], configured(service));

  expect(data).toEqual({ id: "episode_ferry", alreadyDeleted: false });
  expect(service.writes()).toMatchObject([{ operation: "deleteEpisode", id: "episode_ferry" }]);
});

test("succeeds for an Episode that was deleted before, and says so", async () => {
  const service = await start();
  await succeeds([...DELETE, "--yes"], configured(service));

  const { data } = await succeeds([...DELETE, "--yes"], configured(service));

  expect(data).toEqual({ id: "episode_ferry", alreadyDeleted: true });
  expect(service.writes()).toHaveLength(1);
});

test("--dry-run shows the Episode without Confirmation and deletes nothing", async () => {
  const service = await start();

  const { plan } = await succeeds([...DELETE, "--dry-run"], configured(service));

  expect(plan).toEqual({ id: "episode_ferry", title: "The last ferry", alreadyDeleted: false });
  expect(service.writes()).toEqual([]);
});

test("--dry-run says that the Episode was deleted before", async () => {
  const service = await start();
  await succeeds([...DELETE, "--yes"], configured(service));

  const { plan } = await succeeds([...DELETE, "--dry-run"], configured(service));

  expect(plan).toEqual({ id: "episode_ferry", title: null, alreadyDeleted: true });
});

test("does not find an ID that no Episode ever had", async () => {
  const service = await start();

  const error = await fails(["episode", "delete", "episode_ghost", "--yes"], configured(service));

  expect(error).toMatchObject({ code: "NOT_FOUND", outcome: "not_applied" });
});

test("has no permission for another account's Episode", async () => {
  const service = await start();

  const error = await fails([...DELETE, "--yes"], configured(service, { PODYARD_TOKEN: STRANGER }));

  expect(error).toMatchObject({ code: "PERMISSION_DENIED", outcome: "not_applied" });
  expect(service.writes()).toEqual([]);
});

test("a delete whose reply was lost can be repeated", async () => {
  const service = await start(
    onEveryCall((call) => ({ operation: "deleteEpisode", call, kind: "drop-reply" })),
  );

  const lost = await fails([...DELETE, "--yes"], configured(service));
  await endOutage(service, "DELETE", "/episodes/episode_ferry");
  const { data } = await succeeds([...DELETE, "--yes"], configured(service));

  expect(lost).toMatchObject({
    code: "UNAVAILABLE",
    outcome: "unknown",
    recovery: { strategy: "retry" },
  });
  expect(data).toEqual({ id: "episode_ferry", alreadyDeleted: true });
  expect(service.writes()).toHaveLength(1);
});
