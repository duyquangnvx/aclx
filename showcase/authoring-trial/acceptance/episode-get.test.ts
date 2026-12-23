import { expect, test } from "vitest";

import { configured, EPISODES, fails, start, STRANGER, succeeds, textLike } from "./podyard.ts";

test("reads a published Episode", async () => {
  const service = await start();

  const { data } = await succeeds(["episode", "get", "episode_ferry"], configured(service));

  expect(data).toEqual(EPISODES.published);
});

test("reads a Draft whose audio is still processing", async () => {
  const service = await start();

  const { data } = await succeeds(["episode", "get", "episode_draft"], configured(service));

  expect(data).toEqual(EPISODES.draft);
});

test("does not find an ID that no Episode ever had", async () => {
  const service = await start();

  const error = await fails(["episode", "get", "episode_ghost"], configured(service));

  expect(error).toMatchObject({ code: "NOT_FOUND", outcome: "not_applied" });
});

test("does not find a deleted Episode, and says that it was deleted", async () => {
  const service = await start();
  await fetch(`${service.url}/episodes/episode_ferry`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${configured(service)["PODYARD_TOKEN"] ?? ""}` },
  });

  const error = await fails(["episode", "get", "episode_ferry"], configured(service));

  expect(error).toMatchObject({
    code: "NOT_FOUND",
    outcome: "not_applied",
    message: textLike(/deleted/iu),
  });
});

test("has no permission for another account's Episode", async () => {
  const service = await start();

  const error = await fails(
    ["episode", "get", "episode_ferry"],
    configured(service, { PODYARD_TOKEN: STRANGER }),
  );

  expect(error).toMatchObject({ code: "PERMISSION_DENIED", outcome: "not_applied" });
});
