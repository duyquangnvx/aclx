import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { tempDir } from "./tests/files.ts";
import {
  type Account,
  ANA,
  authWith,
  BEN,
  cliWith,
  clientOf,
  login,
  OTHER_TOKEN,
  setProfile,
  startService,
  TOKEN,
} from "./tests/service.ts";

describe("self auth login", () => {
  test("stores the token with the Profile, and every later call sends it", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);

    const signedIn = await login(client, ["--profile", "live"]);
    const result = await client.run(["list"]);

    expect(signedIn).toMatchObject({ exitCode: 0, stderr: "" });
    expect(signedIn.envelope).toEqual({
      ok: true,
      data: { profile: "live", server: service.url, account: ANA },
      meta: {
        runId: expect.any(String) as unknown,
        durationMs: 0,
        warnings: [],
        profile: "live",
      },
    });
    expect(result.envelope).toMatchObject({ ok: true, meta: { profile: "live" } });
    expect(service.received).toEqual([
      { path: "/account", authorization: `Bearer ${TOKEN}` },
      { path: "/shows", authorization: `Bearer ${TOKEN}` },
    ]);
  });

  test("replaces the Sign-in, also with another account", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);

    await login(client);
    const again = await login(client, [], { token: OTHER_TOKEN });
    await client.run(["list"]);

    expect(again.envelope).toMatchObject({ ok: true, data: { profile: "live", account: BEN } });
    expect(service.received.at(-1)).toEqual({
      path: "/shows",
      authorization: `Bearer ${OTHER_TOKEN}`,
    });
  });

  test("reads the token from a file", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    const cwd = await tempDir();
    await writeFile(join(cwd, "token.txt"), `${TOKEN}\n`);

    const result = await client.run(["self", "auth", "login", "--token-file", "token.txt"], {
      cwd,
    });

    expect(result.envelope).toMatchObject({ ok: true, data: { account: ANA } });
  });

  test("creates 'default' when there is no Profile, and stores the server in it", async () => {
    const service = await startService();
    const client = clientOf();
    const env = { POD_YARD_URL: service.url, POD_YARD_TEAM: "blue" };

    const signedIn = await login(client, [], { env });
    const profiles = await client.run(["self", "profile", "list"]);
    const result = await client.run(["list"]);

    expect(signedIn.envelope).toMatchObject({
      ok: true,
      data: { profile: "default", server: service.url, account: ANA },
    });
    expect(profiles.envelope).toMatchObject({
      data: [{ profile: "default", settings: { url: service.url } }],
    });
    expect(result.envelope).toMatchObject({ ok: true, meta: { profile: "default" } });
    expect(service.received.at(-1)?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  test("creates nothing when nothing names the server", async () => {
    const client = clientOf();

    const result = await login(client);
    const profiles = await client.run(["self", "profile", "list"]);

    expect(result.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "not_applied",
        message: expect.stringContaining("POD_YARD_URL") as unknown,
      },
    });
    expect(profiles.envelope).toMatchObject({ data: [] });
  });

  test("stores the server in a Profile that has none", async () => {
    const service = await startService();
    const client = clientOf();
    await client.run(["self", "profile", "set", "live", "--team", "blue"]);

    await login(client, ["--profile", "live"], { env: { POD_YARD_URL: service.url } });
    const result = await client.run(["list"]);

    expect(result.envelope).toMatchObject({ ok: true, meta: { profile: "live" } });
    expect(service.received.at(-1)?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  test("starts no Profile for a name that does not exist, and does not choose between two", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await setProfile(client, "staging", service.url);

    const mistyped = await login(client, ["--profile", "liev"]);
    const unnamed = await login(client);
    const profiles = await client.run(["self", "profile", "list", "--fields", "profile"]);

    expect(mistyped.envelope).toMatchObject({
      error: { code: "NOT_FOUND", outcome: "not_started" },
    });
    expect(unnamed.envelope).toMatchObject({
      error: { code: "AMBIGUOUS", outcome: "not_started" },
    });
    expect(profiles.envelope).toMatchObject({
      data: [{ profile: "live" }, { profile: "staging" }],
    });
    expect(service.received).toEqual([]);
  });

  test.each([{ left: ["live"] }, { left: [] }])(
    "signs in to no other Profile in a project whose Profile was deleted, with $left left",
    async ({ left }) => {
      const service = await startService();
      const client = clientOf();
      for (const name of [...left, "staging"]) await setProfile(client, name, service.url);
      await client.run(["self", "profile", "bind", "staging"]);
      await client.run(["self", "profile", "delete", "staging", "--yes"]);

      const refused = await login(client, [], { env: { POD_YARD_URL: service.url } });
      const listed = await client.run(["self", "profile", "list"]);
      await setProfile(client, "staging", service.url);
      const signedIn = await login(client);

      expect(refused.envelope).toMatchObject({
        error: {
          code: "NOT_FOUND",
          outcome: "not_started",
          message: expect.stringContaining("self profile unbind") as unknown,
        },
      });
      expect(listed.envelope).toMatchObject({
        data: left.map((profile) => ({ profile, signIn: null })),
      });
      expect(signedIn.envelope).toMatchObject({ ok: true, data: { profile: "staging" } });
    },
  );

  test("refuses what no token can be, without repeating it", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);

    const result = await login(client, [], { token: "ana\nben" });

    expect(result.envelope).toMatchObject({
      error: { code: "INVALID_INPUT", issues: [{ path: ["token"] }] },
    });
    expect(result.stdout + result.stderr).not.toContain("ben");
    expect(service.received).toEqual([]);
  });

  test("sends no token over http to another machine", async () => {
    const client = clientOf();
    await setProfile(client, "live", "http://pods.example");

    const result = await login(client);
    const shown = await client.run(["self", "profile", "show"]);

    expect(result.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("http://pods.example") as unknown,
      },
    });
    expect(shown.envelope).toMatchObject({ data: { signIn: { source: null } } });
  });

  test("does not read the file while POD_YARD_TOKEN is set", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    const env = { POD_YARD_TOKEN: OTHER_TOKEN };

    const argv = ["self", "auth", "login", "--token-file", "missing.txt", "--profile", "live"];
    const result = await client.run(argv, { env });

    expect(result.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "not_started",
        message: expect.stringContaining("POD_YARD_TOKEN") as unknown,
        recovery: { strategy: "manual" },
      },
    });
    expect(service.received).toEqual([]);
  });
});

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- What an app that casts the reply of its service returns.
const wrongAccount = { id: 7 } as unknown as Account;

describe("the account of a Sign-in", () => {
  test("is in list and show", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await setProfile(client, "staging", service.url);
    await login(client, ["--profile", "live"]);

    const listed = await client.run(["self", "profile", "list"]);
    const shown = await client.run(["self", "profile", "show", "--profile", "live"]);
    const signedOut = await client.run(["self", "profile", "show", "--profile", "staging"]);

    const settings = { url: service.url };
    expect(listed.envelope).toMatchObject({
      data: [
        { profile: "live", settings, signIn: { server: service.url, account: ANA } },
        { profile: "staging", settings, signIn: null },
      ],
    });
    expect(shown.envelope).toHaveProperty("data.signIn", {
      source: "profile",
      variable: "POD_YARD_TOKEN",
      server: service.url,
      account: ANA,
      problem: null,
    });
    expect(signedOut.envelope).toHaveProperty("data.signIn", {
      source: null,
      variable: "POD_YARD_TOKEN",
      server: null,
      account: null,
      problem: expect.stringContaining("'staging' has none") as unknown,
    });
  });

  test("is not asked for when the app cannot tell, and nobody is warned", async () => {
    const service = await startService();
    const client = clientOf(cliWith({ auth: authWith({}) }));
    await setProfile(client, "live", service.url);

    const result = await login(client);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: { account: null },
      meta: { warnings: [] },
    });
    expect(service.received).toEqual([]);
  });

  test.each([
    {
      failure: "fails",
      identify: async (token: string) => Promise.reject(new Error(`401 for ${token}`)),
    },
    {
      failure: "throws",
      identify: (token: string) => {
        throw new Error(`401 for ${token}`);
      },
    },
    { failure: "names the token", identify: (token: string) => ({ id: "1", name: token }) },
    {
      failure: "gives something else",
      identify: () => wrongAccount,
    },
  ])("is left out with a warning when identify $failure", async ({ identify }) => {
    const service = await startService();
    const client = clientOf(cliWith({ auth: authWith({ identify }) }));
    await setProfile(client, "live", service.url);

    const signedIn = await login(client, ["--debug"]);
    const listed = await client.run(["self", "profile", "list"]);
    const result = await client.run(["list"]);

    expect(signedIn.envelope).toMatchObject({
      ok: true,
      data: { profile: "live", account: null },
      meta: { warnings: [{ code: "IDENTIFY_FAILED" }] },
    });
    expect(signedIn.stdout + signedIn.stderr).not.toContain(TOKEN);
    expect(listed.envelope).toMatchObject({
      data: [{ signIn: { server: service.url, account: null } }],
    });
    expect(result.envelope).toMatchObject({ ok: true });
    expect(service.received.at(-1)?.authorization).toBe(`Bearer ${TOKEN}`);
  });
});
