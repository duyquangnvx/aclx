import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { tempDir } from "./tests/files.ts";
import {
  cliWith,
  clientOf,
  login,
  OTHER_TOKEN,
  setProfile,
  startService,
  TOKEN,
} from "./tests/service.ts";

describe("a Run with POD_YARD_TOKEN", () => {
  test("uses no Profile: not the only one, and not the one of the project", async () => {
    const stored = await startService();
    const service = await startService();
    const client = clientOf();
    const cwd = await tempDir();
    await mkdir(join(cwd, ".git"));
    await setProfile(client, "live", stored.url);
    await login(client);
    const env = { POD_YARD_TOKEN: OTHER_TOKEN, POD_YARD_URL: service.url };
    const before = stored.received.length;

    const only = await client.run(["list"], { env });
    const unset = await client.run(["list"], { env: { POD_YARD_TOKEN: OTHER_TOKEN } });
    await setProfile(client, "staging", stored.url);
    await client.run(["self", "profile", "bind", "live"], { cwd });
    const bound = await client.run(["list"], { env, cwd });
    const withoutToken = await client.run(["list"], { cwd });

    for (const { envelope } of [only, bound]) {
      expect(envelope).toMatchObject({ ok: true, meta: { profile: null } });
    }
    expect(unset.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("POD_YARD_URL") as unknown,
      },
      meta: { profile: null },
    });
    expect(withoutToken.envelope).toMatchObject({ ok: true, meta: { profile: "live" } });
    const bearer = { path: "/shows", authorization: `Bearer ${OTHER_TOKEN}` };
    expect(service.received).toEqual([bearer, bearer]);
    expect(stored.received.slice(before)).toEqual([
      { path: "/shows", authorization: `Bearer ${TOKEN}` },
    ]);
  });

  test.each([
    { by: "--profile", argv: ["--profile", "live"], env: {} },
    { by: "POD_YARD_PROFILE", argv: [], env: { POD_YARD_PROFILE: "live" } },
  ])("fails beside a Profile that $by names, and names both", async ({ by, argv, env }) => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);

    const result = await client.run(["list", ...argv], { env: { ...env, POD_YARD_TOKEN: TOKEN } });

    expect(result.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "not_started",
        message: expect.stringMatching(
          new RegExp(`POD_YARD_TOKEN is set .*'live', which ${by} names`, "v"),
        ) as unknown,
        recovery: { strategy: "manual" },
      },
      meta: { profile: null },
    });
    expect(service.received).toEqual([]);
  });
});

describe("a token in the environment", () => {
  test("goes over http to this machine only", async () => {
    const reached: string[] = [];
    const client = clientOf(cliWith(), {
      deps: () => {
        reached.push("the factory");
        return {};
      },
    });

    const result = await client.run(["list"], {
      env: { POD_YARD_TOKEN: TOKEN, POD_YARD_URL: "http://pods.example" },
    });

    expect(result.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "not_started",
        message: expect.stringContaining("http://pods.example") as unknown,
      },
    });
    expect(reached).toEqual([]);
  });
});

describe("the commands for Profiles with POD_YARD_TOKEN", () => {
  test("work on what is stored", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);
    const env = { POD_YARD_TOKEN: OTHER_TOKEN };

    const listed = await client.run(["self", "profile", "list"], { env });
    const set = await client.run(["self", "profile", "set", "live", "--team", "blue"], { env });
    const signedOut = await client.run(["self", "auth", "logout", "--profile", "live", "--yes"], {
      env,
    });
    const deleted = await client.run(["self", "profile", "delete", "live", "--yes"], { env });

    expect(listed.envelope).toMatchObject({ data: [{ profile: "live", signIn: {} }] });
    expect(set.envelope).toMatchObject({ ok: true });
    expect(signedOut.envelope).toMatchObject({ data: { profile: "live", removed: true } });
    expect(deleted.envelope).toMatchObject({ ok: true });
  });

  test("say in show that the variable is in use", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);
    const env = { POD_YARD_TOKEN: OTHER_TOKEN };

    const unnamed = await client.run(["self", "profile", "show"], { env });
    const named = await client.run(["self", "profile", "show", "--profile", "live"], { env });

    const inUse = { source: "variable", variable: "POD_YARD_TOKEN", server: null, account: null };
    expect(unnamed.envelope).toMatchObject({
      ok: true,
      data: {
        profile: null,
        chosenBy: null,
        problem: null,
        settings: { url: { value: null, source: null } },
        signIn: { ...inUse, problem: null },
      },
    });
    expect(named.envelope).toMatchObject({
      ok: true,
      data: {
        profile: "live",
        chosenBy: "flag",
        problem: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining("POD_YARD_TOKEN") as unknown,
        },
        settings: { url: { value: service.url, source: "profile" } },
        signIn: inUse,
      },
    });
  });
});
