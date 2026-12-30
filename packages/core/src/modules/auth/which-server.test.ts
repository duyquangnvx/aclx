import { describe, expect, test } from "vitest";
import { z } from "zod";

import {
  authWith,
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

  test("leads to a sign-in when only a variable names a server any more, which then holds without it", async () => {
    const service = await startService();
    const other = await startService();
    const env = { POD_YARD_URL: other.url };
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);
    await client.run(["self", "profile", "set", "live", "--input", "-"], {
      stdin: JSON.stringify({ url: null }),
    });

    const result = await client.run(["list"], { env });
    const before = [...other.received];
    await login(client, [], { env });
    const after = await client.run(["list"]);

    expect(result.envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        outcome: "not_started",
        message: expect.stringContaining(
          `The Profile 'live' was signed in to ${service.url} and has no 'url' any more, and POD_YARD_URL is ${other.url}`,
        ) as unknown,
        recovery: { command: "pod-yard self auth login --profile live" },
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

  test("goes to its server while a variable names that one, also after the Profile got another", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);
    await setProfile(client, "live", "https://later.example.com");

    const result = await client.run(["list"], { env: { POD_YARD_URL: service.url } });

    expect(result.envelope).toMatchObject({ ok: true });
  });

  test("does not go to a third server, and the Run names the one that the Profile got later", async () => {
    const service = await startService();
    const client = clientOf();
    await setProfile(client, "live", service.url);
    await login(client);
    await setProfile(client, "live", "https://later.example.com");

    const result = await client.run(["list"], {
      env: { POD_YARD_URL: "https://third.example.com" },
    });

    expect(result.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining(
          "POD_YARD_URL is https://third.example.com, but the Profile 'live' is for https://later.example.com.",
        ) as unknown,
      },
    });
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

const UNENCRYPTED_URL = "http://shop.example.com";

const failureSchema = z.object({ error: z.object({ message: z.string() }) });

describe("a Run without a sign-in whose server login refuses", () => {
  test.each([
    {
      why: "there is no Profile, and its address is not https",
      stored: [],
      signsInAfter: null,
      env: { POD_YARD_URL: UNENCRYPTED_URL },
      message: `No token goes to ${UNENCRYPTED_URL}`,
    },
    {
      why: "there is no Profile, and nothing names one",
      stored: [],
      signsInAfter: null,
      env: {},
      message: "nothing gives 'url'",
    },
    {
      why: "a variable names another one than the Profile",
      stored: [{ url: "https://live.example.com" }],
      signsInAfter: null,
      env: { POD_YARD_URL: "https://other.example.com" },
      message:
        "POD_YARD_URL is https://other.example.com, but the Profile 'live' is for https://live.example.com.",
    },
    {
      why: "its address is not https",
      stored: [{ url: UNENCRYPTED_URL }],
      signsInAfter: null,
      env: {},
      message: `No token goes to ${UNENCRYPTED_URL}`,
    },
    {
      why: "nothing names one",
      stored: [{}],
      signsInAfter: null,
      env: {},
      message: "nothing gives 'url'",
    },
    {
      why: "it got an address that is not https after a sign-in",
      stored: [{ url: "https://live.example.com" }, { url: UNENCRYPTED_URL }],
      signsInAfter: 0,
      env: {},
      message: `No token goes to ${UNENCRYPTED_URL}`,
    },
  ])("gives the reason of login when $why", async ({ stored, signsInAfter, env, message }) => {
    const client = clientOf(
      cliWith({ settings: { url: z.string().optional() }, auth: authWith({}) }),
    );
    for (const [index, settings] of stored.entries()) {
      await client.run(["self", "profile", "set", "live", "--input", "-"], {
        stdin: JSON.stringify(settings),
      });
      if (index === signsInAfter) await login(client);
    }

    const result = await client.run(["list"], { env });
    const shown = await client.run(["self", "profile", "show"], { env });
    const refused = await login(client, [], { env });

    for (const { envelope } of [result, refused]) {
      expect(envelope).toMatchObject({
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining(message) as unknown,
        },
      });
      expect(envelope).not.toHaveProperty("error.recovery.command");
    }
    const { error } = failureSchema.parse(refused.envelope);
    expect(result.envelope).toHaveProperty("error.message", error.message);
    expect(result.envelope).toHaveProperty("error.outcome", "not_started");
    expect(shown.envelope).toHaveProperty(
      "data.signIn.problem",
      expect.stringContaining(message) as unknown,
    );
  });
});

describe("a sign-in to the server of a default that is given after a transform", () => {
  test.each([
    { how: "changes a written address", prefix: "http://", stores: () => ({}) },
    { how: "leaves it as it is", prefix: "", stores: (url: string) => ({ url }) },
  ])("holds for later calls when the transform $how", async ({ prefix, stores }) => {
    const service = await startService();
    const url = z
      .string()
      .transform((written) => `${prefix}${written}`)
      .default(service.url);
    const client = clientOf(cliWith({ settings: { url } }));

    const signedIn = await login(client);
    const result = await client.run(["list"]);
    const profiles = await client.run(["self", "profile", "list"]);

    expect(signedIn.envelope).toMatchObject({ ok: true, data: { server: service.url } });
    expect(result.envelope).toMatchObject({ ok: true, meta: { profile: "default" } });
    expect(service.received.at(-1)).toEqual({ path: "/shows", authorization: `Bearer ${TOKEN}` });
    expect(profiles.envelope).toHaveProperty("data.0.settings", stores(service.url));
  });
});
