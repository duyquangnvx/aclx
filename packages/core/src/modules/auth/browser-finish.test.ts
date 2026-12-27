import { rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import type { Interrupt } from "../host/host.ts";
import {
  answered,
  browserCli,
  codesSent,
  isOpen,
  linkIn,
  redirectUriIn,
  SIGN_IN_AGAIN,
  SIGNED_IN,
  started,
  visit,
} from "./tests/browser.ts";
import { tempDir } from "./tests/files.ts";
import {
  type Answer,
  AUTHORIZATION_CODE,
  CLIENT_SECRET,
  clientAt,
  deviceClient,
  FINISH,
  granted,
  LOGIN,
  LOGOUT,
  oauthError,
  recorded,
  secretsIn,
  startProvider,
} from "./tests/provider.ts";
import { ANA } from "./tests/service.ts";

const NOW = Date.UTC(2026, 0, 1);
const LIFETIME_MS = 900_000;

const SHORTLY = [...FINISH, "--timeout", "400ms"];

function addressesOfTheMachine(): readonly string[] {
  return Object.values(networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .filter((address) => address.family === "IPv4" || address.scopeid === 0)
    .map(({ family, address }) => (family === "IPv4" ? address : `[${address}]`));
}

describe("self auth finish in the browser", () => {
  test("takes the approval that comes while it waits, shows the way back, and stores the Sign-in", async () => {
    const begun = await started();
    const { provider, client, link } = begun;

    const [finished, page] = await answered(begun, provider.allow(link));
    const list = await client.run(["list"]);

    expect(finished).toMatchObject({ exitCode: 0, stderr: "" });
    expect(finished.envelope).toEqual({
      ok: true,
      data: { profile: "live", server: provider.url, account: ANA },
      meta: { runId: expect.any(String) as unknown, durationMs: 0, warnings: [], profile: "live" },
    });
    expect(list.envelope).toMatchObject({ ok: true, data: { status: 200 } });
    expect(page.status).toBe(200);
    expect(page.text).toContain("pod-yard has your approval");
    expect(page.text).toContain("go back to where you got the link");
    expect(page.text).not.toMatch(/signed in/iv);
    expect(await isOpen(redirectUriIn(link))).toBe(false);
  });

  test("shows a page that holds nothing of the answer and passes nothing on", async () => {
    const begun = await started();
    const { provider, link } = begun;

    const [, { text, headers }] = await answered(begun, provider.allow(link, { note: "<b>W8ub" }));

    const state = new URL(link).searchParams.get("state") ?? "";
    for (const part of [AUTHORIZATION_CODE, state, "W8ub", provider.url]) {
      expect(text).not.toContain(part);
    }
    expect(headers).toMatchObject({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "content-security-policy": expect.stringContaining("default-src 'none'") as unknown,
    });
  });

  test("proves with the code that it started the sign-in, and sends a client secret in the header", async () => {
    const cli = browserCli((url) => ({
      issuer: url,
      ...clientAt(url, { clientSecret: CLIENT_SECRET }),
    }));
    const begun = await started({}, cli);
    const { provider, link } = begun;

    const [finished] = await answered(begun, provider.allow(link));

    expect(finished.envelope).toMatchObject(SIGNED_IN);
    expect(provider.received.find(({ path }) => path === "/token")).toEqual({
      path: "/token",
      form: {
        grant_type: "authorization_code",
        code: AUTHORIZATION_CODE,
        redirect_uri: redirectUriIn(link).href,
        code_verifier: expect.stringMatching(/^[\w\-]{43,128}$/v) as unknown,
        client_id: "pod-yard",
      },
      authorization: `Basic ${btoa("pod-yard:client-S3cr%3Aet%2F7")}`,
    });
  });

  test("takes the approval of a server whose address is an IPv6 one", async () => {
    const cli = browserCli((url) => ({
      ...clientAt(url),
      endpoints: {
        authorization: "https://[2001:db8::1]:8443/authorize",
        token: `${url}/token`,
        deviceAuthorization: `${url}/device_authorization`,
      },
    }));
    const begun = await started({}, cli);

    const [finished] = await answered(begun, begun.provider.allow(begun.link));

    expect(finished.envelope).toMatchObject(SIGNED_IN);
  });

  test("ends with its Timeout, and the next one takes the approval", async () => {
    const begun = await started();
    const { provider, client, link } = begun;

    const late = await client.run(SHORTLY);
    const closed = !(await isOpen(redirectUriIn(link)));
    const [finished] = await answered(begun, provider.allow(link));

    expect(late.envelope).toMatchObject({
      error: {
        code: "DEADLINE_EXCEEDED",
        outcome: "not_applied",
        message: expect.stringContaining("still waits") as unknown,
        recovery: { strategy: "retry" },
      },
    });
    expect(closed).toBe(true);
    expect(finished.envelope).toMatchObject(SIGNED_IN);
  });

  test("keeps the sign-in waiting after an Interrupt", async () => {
    const begun = await started();
    const { provider, client, link } = begun;
    const interrupt = Promise.withResolvers<(signal: Interrupt) => void>();

    const finishing = client.run(FINISH, { interrupts: interrupt.resolve });
    await visit(redirectUriIn(link));
    (await interrupt.promise)("SIGINT");
    const stopped = await finishing;
    const [finished] = await answered(begun, provider.allow(link));

    expect(stopped.envelope).toMatchObject({
      error: { code: "CANCELLED", outcome: "not_applied" },
    });
    expect(finished.envelope).toMatchObject(SIGNED_IN);
  });

  test("succeeds again after it has succeeded, without the browser and the server", async () => {
    const begun = await started();
    const { provider, client, link } = begun;
    await answered(begun, provider.allow(link));

    const again = await client.run(FINISH, { now: NOW + 2 * LIFETIME_MS });

    expect(again.envelope).toMatchObject(SIGNED_IN);
    expect(codesSent(provider)).toHaveLength(1);
  });

  test("succeeds twice at once, with one approval and one request for tokens", async () => {
    const begun = await started({ token: (asked) => (asked === 1 ? granted({}, 500) : undefined) });
    const { provider, client, link } = begun;

    const both = Promise.all([client.run(FINISH), client.run(FINISH)]);
    const address = provider.allow(link);
    await visit(redirectUriIn(link));
    await visit(address);

    for (const { envelope } of await both) expect(envelope).toMatchObject(SIGNED_IN);
    expect(codesSent(provider)).toHaveLength(1);
  });

  test("listens on 127.0.0.1 and on no other address of the machine", async () => {
    const { provider, client, link } = await started();
    const { port } = redirectUriIn(link);

    const finishing = client.run(FINISH);
    await visit(redirectUriIn(link));
    const hosts = addressesOfTheMachine();
    const open = await Promise.all(hosts.map(async (host) => isOpen(`http://${host}:${port}/`)));
    await visit(provider.allow(link));

    expect(hosts.filter((_host, index) => open[index])).toEqual(["127.0.0.1"]);
    expect((await finishing).envelope).toMatchObject(SIGNED_IN);
  });

  test("goes on waiting while another call listens, and takes over when that one stops", async () => {
    const begun = await started();
    const { provider, client, link } = begun;

    const first = client.run([...FINISH, "--timeout", "5s"]);
    await visit(redirectUriIn(link));
    const second = client.run(FINISH);
    const stopped = await first;
    await visit(provider.allow(link));

    expect(stopped.envelope).toMatchObject({ error: { code: "DEADLINE_EXCEEDED" } });
    expect((await second).envelope).toMatchObject(SIGNED_IN);
  }, 15_000);

  test("does not wait for a browser that keeps its connections open", async () => {
    const begun = await started();
    const { provider, link } = begun;
    const { port, hostname } = redirectUriIn(link);

    const finishing = begun.client.run([...FINISH, "--timeout", "10s"]);
    await visit(redirectUriIn(link));
    const idle = connect(Number(port), hostname);
    idle.on("error", () => {});
    idle.write("GET / HTTP/1.1\r\n");
    const address = new URL(provider.allow(link));
    const page = await new Promise<string>((resolve, reject) => {
      const headers = { connection: "keep-alive" };
      const asked = request(address, { headers, agent: false }, (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (part: string) => {
          text += part;
        });
        response.on("end", () => {
          resolve(text);
        });
      });
      asked.on("error", reject);
      asked.end();
    });
    const startedAt = performance.now();
    const finished = await finishing;

    expect(page).toContain("</html>");
    expect(finished.envelope).toMatchObject(SIGNED_IN);
    expect(performance.now() - startedAt).toBeLessThan(3000);
    idle.destroy();
  });
});

describe("an approval that is kept", () => {
  test("is used by the next finish when the server could not be asked, without the browser", async () => {
    const begun = await started({ token: (asked) => (asked === 1 ? "drop" : undefined) });
    const { provider, client, link } = begun;

    const [failed] = await answered(begun, provider.allow(link));
    const finished = await client.run(FINISH, { now: NOW + LIFETIME_MS + 1000 });

    expect(failed.envelope).toMatchObject({
      error: { code: "UNAVAILABLE", outcome: "not_applied", recovery: { strategy: "retry" } },
    });
    expect(finished.envelope).toMatchObject(SIGNED_IN);
  });

  test("still leads to a Sign-in when finish ran out of time while it asked for the tokens", async () => {
    const begun = await started({
      token: (asked) => (asked === 1 ? granted({}, 2000) : undefined),
    });
    const { provider, client, link } = begun;

    const [late] = await Promise.all([
      client.run([...FINISH, "--timeout", "1s"]),
      visit(provider.allow(link)),
    ]);
    const list = await client.run(["list"]);
    const finished = await client.run(FINISH);

    expect(late.envelope).toMatchObject({ error: { code: "DEADLINE_EXCEEDED" } });
    expect(list.envelope).toMatchObject({ ok: true });
    expect(finished.envelope).toMatchObject(SIGNED_IN);
    expect(codesSent(provider)).toHaveLength(1);
  });

  test("ends when the server does not take the code any more", async () => {
    const begun = await started({ token: () => oauthError("invalid_grant") });
    const { provider, client, link } = begun;

    const [finished] = await answered(begun, provider.allow(link));
    const again = await client.run(LOGIN);

    expect(finished.envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED", recovery: SIGN_IN_AGAIN },
    });
    expect(linkIn(again)).not.toBe(link);
  });

  test("is not asked for again and again when the server answers what it never should", async () => {
    const begun = await started({ token: () => oauthError("authorization_pending") });
    const { provider, link } = begun;

    const [finished] = await answered(begun, provider.allow(link));

    expect(finished.envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("'authorization_pending'") as unknown,
      },
    });
    expect(codesSent(provider)).toHaveLength(1);
  });

  test("makes login start anew, since its link was used", async () => {
    const begun = await started({ token: (): Answer => "drop" });
    const { provider, client, link } = begun;
    await answered(begun, provider.allow(link));

    expect(linkIn(await client.run(LOGIN))).not.toBe(link);
  });
});

test("finish listens for no approval that it could not store", async () => {
  const config = await tempDir();
  const provider = await startProvider();
  const client = await deviceClient(provider, browserCli(), {
    env: { POD_YARD_CONFIG_DIR: config },
  });
  const link = linkIn(await client.run(LOGIN));
  await writeFile(join(config, "sign-ins"), "a file where the directory should be");

  const blocked = await client.run(FINISH);
  await rm(join(config, "sign-ins"));
  const [finished] = await Promise.all([client.run(FINISH), visit(provider.allow(link))]);

  expect(blocked.envelope).toMatchObject({
    error: {
      code: "USER_ACTION_REQUIRED",
      message: expect.stringContaining("sign-ins") as unknown,
    },
  });
  expect(finished.envelope).toMatchObject(SIGNED_IN);
});

test("no output holds the code, the tokens, the client secret or the verifier", async () => {
  const provider = await startProvider({
    token: (asked) => (asked === 1 ? "drop" : undefined),
  });
  const cli = browserCli((url) => ({
    issuer: url,
    ...clientAt(url, {
      clientSecret: CLIENT_SECRET,
      identify: (token) => {
        throw new Error(`No account for ${token}`);
      },
    }),
  }));
  const client = recorded(await deviceClient(provider, cli));
  const link = linkIn(await client.run(LOGIN));

  await Promise.all([client.run(FINISH), visit(provider.allow(link))]);
  await client.run(FINISH);
  await client.run(["self", "profile", "show"]);
  await client.run(LOGOUT);

  const verifiers = provider.received.flatMap(({ form }) => form["code_verifier"] ?? []);
  const output = client.output().replaceAll(link, "");
  expect(output).toContain("IDENTIFY_FAILED");
  expect(secretsIn(output)).toEqual([]);
  expect(verifiers).toHaveLength(2);
  for (const verifier of verifiers) expect(output).not.toContain(verifier);
  expect(output).not.toContain(new URL(link).searchParams.get("state"));
});
