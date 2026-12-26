import { describe, expect, test } from "vitest";

import {
  cliWith,
  clientOf,
  list,
  login,
  setProfile,
  startService,
  TOKEN,
} from "./tests/service.ts";

describe("a stored token", () => {
  test("does not go to the server that a variable names, and the Run names the variable", async () => {
    const service = await startService();
    const other = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);

    const result = await client.run(["list"], { env: { POD_YARD_URL: other.url } });

    expect(result.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "not_started",
        message: expect.stringMatching(/POD_YARD_URL is .* the Profile 'live'/v) as unknown,
      },
      meta: { profile: "live" },
    });
    expect(result.envelope).not.toHaveProperty("error.recovery.command");
    expect(other.received).toEqual([]);
  });

  test("does not go to a server that the Profile got later, and the Run asks for a sign-in", async () => {
    const service = await startService();
    const other = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);
    await setProfile(client, "live", other.url);

    const changed = await client.run(["list"]);
    const repeated = await client.run(["list"], { env: { POD_YARD_URL: other.url } });
    const shown = await client.run(["self", "profile", "show"]);
    const before = [...other.received];
    await login(client);
    const after = await client.run(["list"]);

    for (const { envelope } of [changed, repeated]) {
      expect(envelope).toMatchObject({
        error: {
          code: "AUTH_REQUIRED",
          outcome: "not_started",
          recovery: { command: "pod-yard self auth login --profile live" },
        },
      });
    }
    expect(shown.envelope).toMatchObject({
      data: {
        signIn: {
          source: "profile",
          server: service.url,
          problem: expect.stringContaining(service.url) as unknown,
        },
      },
    });
    expect(before).toEqual([]);
    expect(after.envelope).toMatchObject({ ok: true });
  });

  test("is not given to a command with auth: false whose server is another one", async () => {
    const service = await startService();
    const other = await startService();
    const peek = { ...list, auth: false } as const;
    const client = clientOf(
      cliWith({ commands: { peek: async () => ({ input: peek.input, default: peek }) } }),
    );
    await setProfile(client, "live", service.url);
    await login(client);

    const elsewhere = await client.run(["peek"], { env: { POD_YARD_URL: other.url } });
    const result = await client.run(["peek"]);

    expect(elsewhere.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("POD_YARD_URL") as unknown,
      },
    });
    expect(other.received).toEqual([]);
    expect(result.envelope).toMatchObject({ ok: true });
  });

  test("goes to its server when a variable repeats that server or changes another Setting", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);

    const result = await client.run(["list"], {
      env: { POD_YARD_URL: service.url, POD_YARD_TEAM: "blue" },
    });

    expect(result.envelope).toMatchObject({ ok: true });
  });

  test("goes to the server of its own Profile when there are two", async () => {
    const live = await startService();
    const staging = await startService();
    const client = clientOf();
    await setProfile(client, "live", live.url);
    await setProfile(client, "staging", staging.url);
    await login(client, ["--profile", "live"]);

    const signedIn = await client.run(["list", "--profile", "live"]);
    const signedOut = await client.run(["list", "--profile", "staging"]);

    expect(signedIn.envelope).toMatchObject({ ok: true });
    expect(signedOut.envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        recovery: {
          strategy: "manual",
          command: "pod-yard self auth login --profile staging",
          argv: ["pod-yard", "self", "auth", "login", "--profile", "staging"],
        },
      },
      meta: { profile: "staging" },
    });
    expect(staging.received).toEqual([]);
  });

  test("is not made for a server that a variable names in place of the Profile's", async () => {
    const service = await startService();
    const other = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);

    const result = await login(client, [], { env: { POD_YARD_URL: other.url } });
    const listed = await client.run(["self", "profile", "list"]);

    expect(result.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("POD_YARD_URL") as unknown,
      },
    });
    expect(listed.envelope).toMatchObject({
      data: [{ profile: "live", settings: { url: service.url }, signIn: null }],
    });
    expect([...service.received, ...other.received]).toEqual([]);
  });

  test("stays when the service answers 401", async () => {
    const service = await startService(401);
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);

    const first = await client.run(["list"]);
    const second = await client.run(["list"]);

    expect(first.envelope).toMatchObject({ ok: true, data: { status: 401 } });
    expect(second.envelope).toMatchObject({ ok: true, data: { status: 401 } });
    expect(service.received.at(-1)).toEqual({ path: "/shows", authorization: `Bearer ${TOKEN}` });
  });
});
