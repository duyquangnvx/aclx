import { describe, expect, test } from "vitest";

import { browserCli, isOpen, linkIn, redirectUriIn, stateIn } from "./tests/browser.ts";
import {
  clientAt,
  deviceClient,
  FINISH,
  LOGIN,
  type Provider,
  recorded,
  startProvider,
  USER_CODE,
} from "./tests/provider.ts";
import { login, TOKEN } from "./tests/service.ts";

const NOW = Date.UTC(2026, 0, 1);
const LIFETIME_MS = 900_000;

const SECRET_TEXT = /^[\w\-]{43,}$/v;

const WITH_DEVICE = [...LOGIN, "--method", "device"];

function pathsOf({ received }: Provider): readonly string[] {
  return received.map(({ path }) => path);
}

describe("self auth login in the browser", () => {
  test("returns a link to the server, what the user has to know, and the command that waits", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider, browserCli());

    const result = await client.run(LOGIN);

    const link = linkIn(result);
    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
    expect(result.envelope).toEqual({
      ok: true,
      data: {
        profile: "live",
        server: provider.url,
        link,
        instructions:
          "Open the link in a browser on the machine that runs pod-yard. If the browser shows an error after the approval, reload that page while 'pod-yard self auth finish' waits",
        expiresAt: expect.stringMatching(/^2026-01-01T00:15:0\d\.\d{3}Z$/v) as unknown,
      },
      next: {
        command: "pod-yard self auth finish --profile live",
        argv: ["pod-yard", "self", "auth", "finish", "--profile", "live"],
      },
      meta: { runId: expect.any(String) as unknown, durationMs: 0, warnings: [], profile: "live" },
    });
    expect(link.startsWith(`${provider.url}/authorize?`)).toBe(true);
    expect(Object.fromEntries(new URL(link).searchParams)).toEqual({
      response_type: "code",
      client_id: "pod-yard",
      redirect_uri: `http://127.0.0.1:${redirectUriIn(link).port}/callback/127.0.0.1:${new URL(provider.url).port}`,
      scope: "shows",
      state: expect.stringMatching(SECRET_TEXT) as unknown,
      code_challenge: expect.stringMatching(/^[\w\-]{43}$/v) as unknown,
      code_challenge_method: "S256",
    });
    expect(await isOpen(redirectUriIn(link))).toBe(false);
    expect(pathsOf(provider)).toEqual(["/.well-known/oauth-authorization-server"]);
  });

  test("keeps the query that the server's address has, and leaves an empty scope out", async () => {
    const provider = await startProvider();
    const cli = browserCli((url) => ({
      ...clientAt(url, { scopes: [] }),
      endpoints: {
        authorization: `${url}/authorize?tenant=a%20b`,
        token: `${url}/token`,
        deviceAuthorization: `${url}/device_authorization`,
      },
    }));
    const client = await deviceClient(provider, cli);

    const { searchParams } = new URL(linkIn(await client.run(LOGIN)));

    expect(searchParams.get("tenant")).toBe("a b");
    expect(searchParams.has("scope")).toBe(false);
    expect(provider.received).toEqual([]);
  });

  test("returns the same link while it is live, and a new one once it expired", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider, browserCli());

    const first = linkIn(await client.run(LOGIN, { now: NOW }));
    const again = linkIn(await client.run(LOGIN, { now: NOW + LIFETIME_MS - 5000 }));
    const expired = linkIn(await client.run(LOGIN, { now: NOW + LIFETIME_MS + 5000 }));

    expect(again).toBe(first);
    expect(stateIn(expired)).not.toBe(stateIn(first));
    expect(redirectUriIn(expired).pathname).toBe(redirectUriIn(first).pathname);
  });

  test.each([
    { authorization: "https://login.example.com/authorize", path: "/callback/login.example.com" },
    { authorization: "https://LOGIN.example.com:443/v2", path: "/callback/login.example.com" },
    { authorization: "https://login.example.com:8443/", path: "/callback/login.example.com:8443" },
    { authorization: "https://[2001:db8::1]/authorize", path: "/callback/%5B2001:db8::1%5D" },
    { authorization: "https://[2001:db8::1]:8443/", path: "/callback/%5B2001:db8::1%5D:8443" },
  ])("names $authorization in the redirect address", async ({ authorization, path }) => {
    const provider = await startProvider();
    const cli = browserCli((url) => ({
      ...clientAt(url),
      endpoints: {
        authorization,
        token: `${url}/token`,
        deviceAuthorization: `${url}/device_authorization`,
      },
    }));
    const client = await deviceClient(provider, cli);

    expect(redirectUriIn(linkIn(await client.run(LOGIN))).pathname).toBe(path);
  });

  test("names the issuer in the redirect address, wherever its endpoint is", async () => {
    const provider = await startProvider({
      metadata: { authorization_endpoint: "https://login.example.com/authorize" },
    });
    const client = await deviceClient(provider, browserCli());

    const { pathname } = redirectUriIn(linkIn(await client.run(LOGIN)));

    expect(pathname).toBe(`/callback/${new URL(provider.url).host}`);
  });

  test("is chosen by --method out of those the CLI declares, and each method starts anew", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider, browserCli());

    const first = linkIn(await client.run(LOGIN));
    const device = await client.run(WITH_DEVICE);
    const deviceAgain = await client.run(WITH_DEVICE);
    const second = linkIn(await client.run([...LOGIN, "--method", "browser"]));
    const unknown = await client.run([...LOGIN, "--method", "sms"]);

    expect(device.envelope).toMatchObject({ data: { code: USER_CODE } });
    expect(deviceAgain.envelope).toMatchObject({ data: { code: USER_CODE } });
    expect(second).not.toBe(first);
    expect(unknown.envelope).toMatchObject({ error: { code: "INVALID_INPUT" } });
  });

  test("is not the first choice where the CLI lists the device code first", async () => {
    const provider = await startProvider();
    const cli = browserCli(undefined, ["device", "browser"]);
    const client = await deviceClient(provider, cli);

    expect((await client.run(LOGIN)).envelope).toMatchObject({ data: { code: USER_CODE } });
    expect(linkIn(await client.run([...LOGIN, "--method", "browser"]))).toContain("/authorize?");
  });

  test("takes a token instead, but not together with a method", async () => {
    const provider = await startProvider();
    const client = await deviceClient(provider, browserCli());

    const both = await login(client, ["--method", "browser"]);
    const token = await login(client);

    expect(both.envelope).toMatchObject({
      error: {
        code: "INVALID_INPUT",
        issues: [{ path: ["method"], message: expect.stringContaining("--token-file") as unknown }],
      },
    });
    expect(JSON.stringify(both.envelope)).not.toContain(TOKEN);
    expect(token.envelope).toMatchObject({ ok: true, data: { profile: "live" } });
  });
});

describe("a server without a sign-in in the browser", () => {
  test("is USER_ACTION_REQUIRED when it names no address for it", async () => {
    const provider = await startProvider({ metadata: { authorization_endpoint: undefined } });
    const client = await deviceClient(provider, browserCli());

    const { envelope } = await client.run(LOGIN);
    const device = await client.run(WITH_DEVICE);

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        outcome: "not_applied",
        message: expect.stringContaining("in the browser") as unknown,
      },
    });
    expect(device.envelope).toMatchObject({ ok: true });
  });

  test("is one whose address for it is not https", async () => {
    const provider = await startProvider({
      metadata: { authorization_endpoint: "http://pods.example/authorize" },
    });
    const client = await deviceClient(provider, browserCli());

    expect((await client.run(LOGIN)).envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("http://pods.example/authorize") as unknown,
      },
    });
  });
});

test("no output holds what finish needs beside the link", async () => {
  const provider = await startProvider();
  const client = recorded(await deviceClient(provider, browserCli()));

  const link = linkIn(await client.run(LOGIN));
  await client.run(LOGIN);
  await client.run([...FINISH, "--timeout", "300ms"]);
  await client.run(["list"]);
  await client.run(["self", "profile", "show"]);

  expect(client.output().replaceAll(link, "")).not.toContain(stateIn(link));
  expect(client.output()).not.toContain("verifier");
});
