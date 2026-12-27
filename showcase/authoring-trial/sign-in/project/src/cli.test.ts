import assert from "node:assert/strict";
import { test } from "node:test";

import { assertFail, assertOk, checkCli, testCli } from "@aclx/core/testing";

import { cli } from "./cli.js";
import type { Service, Show } from "./service.js";

const env = { AIRWAVE_URL: "https://podcasts.example.com", AIRWAVE_TOKEN: "test-token" };

const TIDES: Show = {
  id: "show_tides",
  title: "Tide Tables",
  description: "Life by the sea",
  followerCount: 1200,
  createdAt: "2026-03-01T08:00:00.000Z",
};

const service: Service = {
  status: async () => ({ ok: true, value: { status: "ok" } }),
  show: async (id) =>
    id === TIDES.id
      ? { ok: true, value: TIDES }
      : { ok: false, reason: "refused", status: 404, detail: `No Show has the ID ${id}.` },
  shows: async () => ({ ok: true, value: { items: [TIDES], nextCursor: null } }),
};

test("the CLI has no problems", async () => {
  assert.deepEqual(await checkCli(cli), []);
});

test("lists the Shows", async () => {
  await using airwave = testCli(cli, { env, deps: () => ({ service }) });

  const result = await airwave.run("show list", {});

  assertOk(result);
  assert.deepEqual(result.envelope.data, [TIDES]);
});

test("says that a Show does not exist", async () => {
  await using airwave = testCli(cli, { env, deps: () => ({ service }) });

  const result = await airwave.run("show get", { id: "show_none" });

  assertFail(result, "NOT_FOUND");
  assert.equal(result.envelope.error.message, "No Show has the ID show_none.");
});

test("asks for the address of the service", async () => {
  await using airwave = testCli(cli, { env: { AIRWAVE_TOKEN: "test-token" } });

  const result = await airwave.run("show list", {});

  assertFail(result, "USER_ACTION_REQUIRED");
  assert.match(result.envelope.error.message, /AIRWAVE_URL/u);
});
