import { stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { platform } from "node:os";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { listen } from "../../tests/loopback.ts";
import { filesIn, tempDir } from "./tests/files.ts";
import {
  type Answer,
  CLIENT_SECRET,
  clientAt,
  deviceCli,
  deviceClient,
  FINISH,
  LOGIN,
  LOGOUT,
  oauthError,
  type Provider,
  recorded,
  secretsIn,
  startProvider,
  USER_CODE,
} from "./tests/provider.ts";
import { ANA, clientOf, login, startService, TOKEN } from "./tests/service.ts";

const NOW = Date.UTC(2026, 0, 1);
const LIFETIME_MS = 600_000;

const PERMISSIONS = 0o777;
const OWNER_ONLY = 0o600;

const METADATA = "/.well-known/oauth-authorization-server";

function pathsOf({ received }: Provider): readonly string[] {
  return received.map(({ path }) => path);
}

describe("self auth login with a device code", () => {
  test("returns the link, the code and the command that waits", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);

    const result = await client.run(LOGIN);
    const list = await client.run(["list"]);

    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
    expect(result.envelope).toEqual({
      ok: true,
      data: {
        profile: "live",
        server: provider.url,
        link: `${provider.url}/device?user_code=${USER_CODE}`,
        shortLink: `${provider.url}/device`,
        code: USER_CODE,
        expiresAt: expect.stringMatching(/^2026-01-01T00:10:0\d\.\d{3}Z$/v) as unknown,
      },
      next: {
        command: "pod-yard self auth finish --profile live",
        argv: ["pod-yard", "self", "auth", "finish", "--profile", "live"],
      },
      meta: { runId: expect.any(String) as unknown, durationMs: 0, warnings: [], profile: "live" },
    });
    expect(list.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(provider.received).toEqual([
      { path: METADATA, form: {}, authorization: null },
      {
        path: "/device_authorization",
        form: { client_id: "pod-yard", scope: "shows" },
        authorization: null,
      },
    ]);
  });

  test("gives the short link twice when the server has no link with the code", async () => {
    const provider = await startProvider({ device: { verification_uri_complete: undefined } });
    const client = await deviceClient(provider);

    const { envelope } = await client.run(LOGIN);

    const link = `${provider.url}/device`;
    expect(envelope).toMatchObject({ data: { link, shortLink: link, code: USER_CODE } });
  });

  test("creates 'default' when there is no Profile, and names it under next", async () => {
    const provider = await startProvider();
    const client = clientOf(deviceCli());

    const started = await client.run(LOGIN, { env: { POD_YARD_URL: provider.url } });
    provider.approve();
    const finished = await client.run([...FINISH, "--profile", "default"]);

    expect(started.envelope).toMatchObject({
      ok: true,
      data: { profile: "default" },
      next: { command: "pod-yard self auth finish --profile default" },
    });
    expect(finished.envelope).toMatchObject({
      ok: true,
      data: { profile: "default", server: provider.url, account: ANA },
    });
  });

  test("returns the same link while it is live, and a new one once it expired", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);

    const first = await client.run(LOGIN, { now: NOW });
    const again = await client.run(LOGIN, { now: NOW + LIFETIME_MS - 5000 });
    const expired = await client.run(LOGIN, { now: NOW + LIFETIME_MS + 5000 });

    expect({ ...again.envelope, meta: null }).toEqual({ ...first.envelope, meta: null });
    expect(again.envelope).toMatchObject({ data: { code: USER_CODE } });
    expect(expired.envelope).toMatchObject({ data: { code: `${USER_CODE}-2` } });
    expect(pathsOf(provider).filter((path) => path === "/device_authorization")).toHaveLength(2);
  });

  test("starts a new sign-in once the last one led to a Sign-in, which stays until then", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);
    await client.run(LOGIN);
    provider.approve();
    await client.run(FINISH);

    const again = await client.run(LOGIN);
    const list = await client.run(["list"]);

    expect(again.envelope).toMatchObject({ data: { code: `${USER_CODE}-2` } });
    expect(list.envelope).toMatchObject({ ok: true });
  });

  test("starts a new sign-in for another server", async () => {
    const provider = await startProvider();
    const other = await startProvider();
    const client = await deviceClient(provider);

    await client.run(LOGIN);
    await client.run(["self", "profile", "set", "live", "--url", other.url]);
    const finished = await client.run(FINISH);
    const again = await client.run(LOGIN);

    expect(finished.envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED", message: expect.stringContaining(provider.url) as unknown },
    });
    expect(again.envelope).toMatchObject({
      data: { link: expect.stringContaining(other.url) as unknown },
    });
    expect(provider.polls()).toBe(0);
  });

  test("still takes a token, which replaces the sign-in that waits", async () => {
    const provider = await startProvider();
    const service = await startService();
    const client = await deviceClient(provider);
    await client.run(LOGIN);

    await client.run(["self", "profile", "set", "live", "--url", service.url]);
    const signedIn = await login(client);
    const finished = await client.run(FINISH);

    expect(signedIn.envelope).toMatchObject({
      ok: true,
      data: { profile: "live", server: service.url, account: ANA },
    });
    expect(finished.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(service.received.at(-1)?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  test("offers no token when the CLI has only the device code", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider, deviceCli(undefined, ["device"]));

    const withToken = await login(client);
    const started = await client.run(LOGIN);

    expect(withToken.envelope).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(started.envelope).toMatchObject({ data: { code: USER_CODE } });
  });

  test("starts with a device code also when the CLI lists the token first", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider, deviceCli(undefined, ["token", "device"]));

    const started = await client.run(LOGIN);

    expect(started.envelope).toMatchObject({ data: { code: USER_CODE } });
  });

  test("takes explicit endpoints from a server without metadata, and sends a client secret in the header", async () => {
    const provider = await startProvider();
    const cli = deviceCli((url) => ({
      ...clientAt(url, { clientSecret: CLIENT_SECRET, scopes: [] }),
      endpoints: { token: `${url}/token`, deviceAuthorization: `${url}/device_authorization` },
    }));
    const client = await deviceClient(provider, cli);
    provider.approve();

    await client.run(LOGIN);
    const finished = await client.run(FINISH);

    const authorization = `Basic ${btoa("pod-yard:client-S3cr%3Aet%2F7")}`;
    expect(finished.envelope).toMatchObject({ ok: true, data: { account: ANA } });
    expect(provider.received.slice(0, 2)).toEqual([
      { path: "/device_authorization", form: { client_id: "pod-yard" }, authorization },
      {
        path: "/token",
        form: {
          client_id: "pod-yard",
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: expect.any(String) as unknown,
        },
        authorization,
      },
    ]);
  });
});

describe("a server that must not be asked", () => {
  test("is one whose metadata names another issuer", async () => {
    const provider = await startProvider({ metadata: { issuer: "https://other.example" } });
    const client = await deviceClient(provider);

    const { envelope } = await client.run(LOGIN);

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "not_applied",
        message: expect.stringContaining("another server") as unknown,
      },
    });
    expect(pathsOf(provider)).toEqual([METADATA]);
  });

  test.each(["token_endpoint", "device_authorization_endpoint", "revocation_endpoint"])(
    "is one whose %s is not https",
    async (endpoint) => {
      const provider = await startProvider({ metadata: { [endpoint]: "http://pods.example/x" } });
      const client = await deviceClient(provider);

      const { envelope } = await client.run(LOGIN);

      expect(envelope).toMatchObject({
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringContaining("http://pods.example/x") as unknown,
        },
      });
      expect(pathsOf(provider)).toEqual([METADATA]);
    },
  );

  test("is an issuer that is not https", async () => {
    const provider = await startProvider();
    const cli = deviceCli((url) => ({ ...clientAt(url), issuer: "http://pods.example" }));
    const client = await deviceClient(provider, cli);

    const { envelope } = await client.run(LOGIN);

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("http://pods.example") as unknown,
      },
    });
  });

  test("is one that shows the user a link that is not https", async () => {
    const provider = await startProvider({ device: { verification_uri: "http://pods.example/d" } });
    const client = await deviceClient(provider);

    const { envelope } = await client.run(LOGIN);

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("http://pods.example/d") as unknown,
      },
    });
  });
});

describe("a server that does not help", () => {
  test("is UNAVAILABLE when it cannot be reached, and starts nothing", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider);
    await provider.stop();

    const { envelope } = await client.run(LOGIN);

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        outcome: "not_applied",
        details: { cause: "network" },
        recovery: { strategy: "retry" },
        message: expect.stringContaining(provider.url) as unknown,
      },
    });
  });

  test.each<{ readonly answer: Answer; readonly code: string }>([
    { answer: { status: 503, body: "Down" }, code: "UNAVAILABLE" },
    { answer: { status: 429, body: {} }, code: "UNAVAILABLE" },
    { answer: "drop", code: "UNAVAILABLE" },
    { answer: { status: 404, body: "Not found" }, code: "USER_ACTION_REQUIRED" },
    { answer: { status: 200, body: "<html>" }, code: "USER_ACTION_REQUIRED" },
    { answer: { status: 302, body: {} }, code: "USER_ACTION_REQUIRED" },
  ])("is $code when its metadata is $answer", async ({ answer, code }) => {
    const provider = await startProvider({ metadata: () => answer });
    const client = await deviceClient(provider);

    const { envelope } = await client.run(LOGIN);

    expect(envelope).toMatchObject({ error: { code, outcome: "not_applied" } });
  });

  test("is USER_ACTION_REQUIRED when what it says is no HTTP", async () => {
    const provider = await startProvider();
    const server = createServer((socket) => {
      socket.on("error", () => socket.destroy()).write("SSH-2.0-OpenSSH_9\r\n");
    });
    const url = `http://${(await listen(server)).address}`;
    const client = await deviceClient({ ...provider, url });

    const { envelope } = await client.run(LOGIN);

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: `${url} did not answer the sign-in with HTTP. Ask the user whether the CLI has the right server`,
        outcome: "not_applied",
        recovery: { strategy: "manual" },
      },
    });
  });

  test("is USER_ACTION_REQUIRED when it does not know the client, or has no device codes", async () => {
    const strict = await startProvider({ device: oauthError("invalid_client", 401) });
    const old = await startProvider({ metadata: { device_authorization_endpoint: undefined } });

    const unknown = await (await deviceClient(strict)).run(LOGIN);
    const without = await (await deviceClient(old)).run(LOGIN);

    expect(unknown.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("'invalid_client'") as unknown,
      },
    });
    expect(without.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("device code") as unknown,
      },
    });
  });
});

test.each([{ command: LOGIN }, { command: FINISH }])(
  "$command fails while a token is in the environment, before the server is asked",
  async ({ command }) => {
    const provider = await startProvider();
    const client = await deviceClient(provider);

    const { envelope } = await client.run(command, { env: { POD_YARD_TOKEN: TOKEN } });

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "not_started",
        message: expect.stringContaining("POD_YARD_TOKEN") as unknown,
      },
    });
    expect(provider.received).toEqual([]);
  },
);

test("a command without a Sign-in tells how to get one", async () => {
  const provider = await startProvider();
  const client = await deviceClient(provider);

  const { envelope } = await client.run(["list"]);

  expect(envelope).toMatchObject({
    error: {
      code: "AUTH_REQUIRED",
      outcome: "not_started",
      message:
        "A sign-in is needed, and the Profile 'live' has none. Run 'pod-yard self auth login --profile live' and show the user the link that it returns",
      recovery: {
        strategy: "manual",
        command: "pod-yard self auth login --profile live",
        argv: ["pod-yard", "self", "auth", "login", "--profile", "live"],
      },
    },
  });
});

test("no output holds the device code, the tokens or the client secret", async () => {
  const provider = await startProvider({
    token: (poll) => (poll === 1 ? oauthError("authorization_pending") : undefined),
  });
  const cli = deviceCli((url) => ({
    issuer: url,
    ...clientAt(url, {
      clientSecret: CLIENT_SECRET,
      identify: (token) => {
        throw new Error(`No account for ${token}`);
      },
    }),
  }));
  const client = recorded(await deviceClient(provider, cli));

  await client.run(LOGIN);
  provider.approve();
  await client.run(FINISH);
  await client.run(FINISH);
  await client.run(["list"]);
  await client.run(["self", "profile", "show"]);
  await client.run(["self", "profile", "list"]);
  await client.run(LOGOUT);
  await client.run(FINISH);

  expect(client.output()).toContain("IDENTIFY_FAILED");
  expect(secretsIn(client.output())).toEqual([]);
});

test.skipIf(platform() === "win32")("what waits is readable by its owner only", async () => {
  const provider = await startProvider();
  const config = await tempDir();
  const env = { POD_YARD_CONFIG_DIR: config };
  await (await deviceClient(provider, deviceCli(), { env })).run(LOGIN);

  const files = await filesIn(config);
  const modes = await Promise.all(files.map(async (file) => (await stat(file)).mode & PERMISSIONS));

  expect(files.length).toBeGreaterThan(1);
  expect(new Set(modes)).toEqual(new Set([OWNER_ONLY]));
});

test("a module that does not name a server is a fault of the CLI", async () => {
  const provider = await startProvider();
  const cli = deviceCli();
  const { auth } = cli;
  if (auth === undefined) throw new Error("Expected auth");
  const client = await deviceClient(provider, {
    ...cli,
    auth: { ...auth, load: async () => ({ default: () => ({ clientId: "pod-yard" }) }) },
  });

  const { envelope, stderr } = await client.run([...LOGIN, "--debug"]);

  expect(envelope).toMatchObject({ error: { code: "INTERNAL" } });
  expect(stderr).toContain("issuer or endpoints");
});

test("a configuration directory that cannot be written ends before the link is of use", async () => {
  const provider = await startProvider();
  const config = join(await tempDir(), "config");
  await writeFile(config, "a file");
  const client = clientOf(deviceCli(), {
    env: { POD_YARD_CONFIG_DIR: config, POD_YARD_URL: provider.url },
  });

  const { envelope } = await client.run(LOGIN);

  expect(envelope).toMatchObject({ error: { code: "USER_ACTION_REQUIRED" } });
});
