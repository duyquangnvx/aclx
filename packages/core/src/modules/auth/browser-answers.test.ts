import { request } from "node:http";

import { describe, expect, test } from "vitest";

import {
  answered,
  browserCli,
  codesSent,
  isOpen,
  linkIn,
  occupy,
  redirectUriIn,
  SIGN_IN_AGAIN,
  SIGNED_IN,
  started,
  visit,
} from "./tests/browser.ts";
import {
  AUTHORIZATION_CODE,
  deviceClient,
  FINISH,
  LOGIN,
  LOGOUT,
  recorded,
  startProvider,
  USER_CODE,
} from "./tests/provider.ts";

const NOW = Date.UTC(2026, 0, 1);
const LIFETIME_MS = 900_000;

function onPortOf(link: string, address: string): string {
  const { port } = redirectUriIn(link);
  return Object.assign(new URL(address), { port }).href;
}

describe("a request that is not the answer", () => {
  test("changes nothing, learns nothing and does not end the wait", async () => {
    const begun = await started();
    const { provider, client, link } = begun;
    const address = provider.allow(link);
    const callback = redirectUriIn(link);
    const { origin } = callback;
    const withState = (state: string): string => address.replace(/state=[^&]+/v, `state=${state}`);

    const finishing = client.run(FINISH);
    const pages = await Promise.all([
      visit(`${origin}/`),
      visit(`${origin}/favicon.ico`),
      visit(callback),
      visit(withState("wrong")),
      visit(withState("")),
      visit(`${address}&state=second`),
      visit(address.replace(AUTHORIZATION_CODE, "")),
      visit(`${address}&code=second`),
      visit(address, { method: "POST" }),
      visit(address, { method: "OPTIONS" }),
    ]);
    const sentMeanwhile = codesSent(provider);
    const head = await fetch(address, { method: "HEAD" });
    await visit(address);
    const finished = await finishing;

    const [first] = pages;
    expect(first?.status).toBe(404);
    expect(first?.text).not.toContain("pod-yard");
    for (const { status, text } of pages)
      expect({ status, text }).toEqual({ status: 404, text: first?.text });
    expect(head.status).toBe(404);
    expect(sentMeanwhile).toEqual([]);
    expect(finished.envelope).toMatchObject(SIGNED_IN);
  });

  test("is one with another Host, as a page that rebinds its name would send", async () => {
    const begun = await started();
    const { provider, client, link } = begun;
    const address = new URL(provider.allow(link));

    const finishing = client.run(FINISH);
    await visit(redirectUriIn(link));
    const status = await new Promise((resolve) => {
      const headers = { host: `pods.example:${address.port}` };
      request(address, { headers }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).end();
    });
    await visit(address);

    expect(status).toBe(404);
    expect((await finishing).envelope).toMatchObject(SIGNED_IN);
  });
});

describe("the answer to a sign-in that is over", () => {
  test("does not end or answer the next one, whose redirect address is the same", async () => {
    const begun = await started();
    const { provider, client, link } = begun;
    const old = provider.allow(link);
    await client.run([...LOGIN, "--method", "device"]);
    const next = linkIn(await client.run([...LOGIN, "--method", "browser"]));

    const finishing = client.run(FINISH);
    const early = await visit(onPortOf(next, old));
    const sentMeanwhile = codesSent(provider);
    await visit(provider.allow(next));

    expect(redirectUriIn(next).pathname).toBe(redirectUriIn(link).pathname);
    expect(early.status).toBe(404);
    expect(early.text).toContain("Open the newest link");
    expect(sentMeanwhile).toEqual([]);
    expect((await finishing).envelope).toMatchObject(SIGNED_IN);
  });

  test("changes nothing when its page is loaded again during the next one", async () => {
    const begun = await started();
    const { provider, client, link } = begun;
    const old = provider.allow(link);
    await answered(begun, old);
    const next = linkIn(await client.run(LOGIN));

    const finishing = client.run(FINISH);
    const reloaded = await visit(onPortOf(next, old));
    await visit(provider.allow(next));

    expect(reloaded.status).toBe(404);
    expect((await finishing).envelope).toMatchObject(SIGNED_IN);
    expect(codesSent(provider)).toHaveLength(2);
  });
});

describe("an answer that ends the sign-in", () => {
  test.each<{
    readonly answer: Readonly<Record<string, string | undefined>>;
    readonly says: string;
  }>([
    { answer: { code: undefined, error: "access_denied" }, says: "denied" },
    { answer: { code: undefined, error: "server_error" }, says: "could not complete" },
    { answer: { iss: "https://other.example" }, says: "another server" },
    { answer: { iss: undefined }, says: "another server" },
    { answer: { iss: "" }, says: "another server" },
    { answer: { iss: undefined, code: undefined, error: "access_denied" }, says: "another server" },
  ])("$answer is AUTH_REQUIRED, then and later, and sends no code", async ({ answer, says }) => {
    const begun = await started();
    const { provider, client, link } = begun;

    const [finished, page] = await answered(begun, provider.allow(link, answer));
    const again = await client.run(FINISH);
    const anew = await client.run(LOGIN);

    for (const { envelope } of [finished, again]) {
      expect(envelope).toMatchObject({
        error: {
          code: "AUTH_REQUIRED",
          outcome: "not_applied",
          message: expect.stringContaining(says) as unknown,
          recovery: SIGN_IN_AGAIN,
        },
      });
    }
    expect(page.text).toContain("go back to where you got the link");
    expect(page.text).not.toContain("has your approval");
    expect(codesSent(provider)).toEqual([]);
    expect(linkIn(anew)).not.toBe(link);
  });

  test.each([
    { path: "of another server", change: () => "/callback/pods.example" },
    { path: "with more after it", change: (path: string) => `${path}/` },
    { path: "that names no server", change: () => "/callback" },
  ])("is one with the right state on a path $path", async ({ change }) => {
    const begun = await started({
      metadata: { authorization_response_iss_parameter_supported: undefined },
    });
    const { provider, client, link } = begun;
    const address = new URL(provider.allow(link, { iss: undefined }));
    address.pathname = change(address.pathname);

    const [finished, page] = await answered(begun, address.href);
    const again = await client.run(FINISH);

    for (const { envelope } of [finished, again]) {
      expect(envelope).toMatchObject({
        error: {
          code: "AUTH_REQUIRED",
          message: expect.stringContaining("another server") as unknown,
          recovery: SIGN_IN_AGAIN,
        },
      });
    }
    expect(page.text).not.toContain("has your approval");
    expect(codesSent(provider)).toEqual([]);
  });

  test("is compared with the issuer as it is written", async () => {
    const begun = await started();
    const { provider, link } = begun;

    const [finished] = await answered(begun, provider.allow(link, { iss: `${provider.url}/` }));

    expect(finished.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
    expect(codesSent(provider)).toEqual([]);
  });

  test("may lack iss where the server promises none, but not have a wrong one", async () => {
    const script = { metadata: { authorization_response_iss_parameter_supported: undefined } };
    const without = await started(script);
    const wrong = await started(script);

    const [finished] = await answered(
      without,
      without.provider.allow(without.link, { iss: undefined }),
    );
    const [refused] = await answered(
      wrong,
      wrong.provider.allow(wrong.link, { iss: "https://x.example" }),
    );

    expect(finished.envelope).toMatchObject(SIGNED_IN);
    expect(refused.envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
  });

  test("needs a person when the server refuses the request itself, in no words of its own", async () => {
    const provider = await startProvider();
    const client = recorded(await deviceClient(provider, browserCli()));
    const link = linkIn(await client.run(LOGIN));
    const refusal = { code: undefined, error: "invalid_scope", error_description: "No, W8ub" };

    const [{ envelope }] = await Promise.all([
      client.run(FINISH),
      visit(provider.allow(link, refusal)),
    ]);

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: expect.stringContaining("'invalid_scope'") as unknown,
      },
    });
    expect(client.output()).not.toContain("W8ub");
  });

  test.each(["invalid_scope", "interaction_required"])(
    "makes login start anew when the server refused the link with %s",
    async (error) => {
      const begun = await started();
      const { provider, client, link } = begun;

      const [refused] = await answered(begun, provider.allow(link, { code: undefined, error }));
      const again = await client.run(FINISH);
      const anew = await client.run(LOGIN);

      expect(refused.envelope).toMatchObject({ error: { code: "USER_ACTION_REQUIRED" } });
      expect(again.envelope).toMatchObject({
        error: {
          code: "AUTH_REQUIRED",
          message: expect.stringContaining("refused the link") as unknown,
          recovery: SIGN_IN_AGAIN,
        },
      });
      expect(linkIn(anew)).not.toBe(link);
    },
  );
});

describe("a sign-in in the browser that nobody can approve any more", () => {
  test("is one whose time is over", async () => {
    const { client, link } = await started();

    const { envelope } = await client.run(FINISH, { now: NOW + LIFETIME_MS + 5000 });

    expect(envelope).toMatchObject({
      error: { code: "AUTH_REQUIRED", recovery: SIGN_IN_AGAIN },
    });
    expect(await isOpen(redirectUriIn(link))).toBe(false);
  });

  test.each([
    { program: "answers", answer: "text" },
    { program: "says nothing", answer: null },
  ])(
    "is one whose port another program has that $program, and login starts anew",
    async ({ answer }) => {
      const { client, link } = await started();
      await occupy(redirectUriIn(link), (_request, response) => {
        if (answer !== null) response.end(answer);
      });

      const { envelope } = await client.run(FINISH);
      const again = await client.run(LOGIN);

      expect(envelope).toMatchObject({
        error: {
          code: "AUTH_REQUIRED",
          message: expect.stringContaining("Another program") as unknown,
          recovery: SIGN_IN_AGAIN,
        },
      });
      expect(redirectUriIn(linkIn(again)).port).not.toBe(redirectUriIn(link).port);
    },
  );

  test("is one that logout ended while finish waits", async () => {
    const { client, link } = await started();

    const finishing = client.run(FINISH);
    await visit(redirectUriIn(link));
    await client.run(LOGOUT);

    expect((await finishing).envelope).toMatchObject({ error: { code: "AUTH_REQUIRED" } });
  });

  test("is one that a device code replaced", async () => {
    const { provider, client, link } = await started();

    const finishing = client.run(FINISH);
    await visit(redirectUriIn(link));
    const device = await client.run([...LOGIN, "--method", "device"]);
    provider.approve();

    expect(device.envelope).toMatchObject({ data: { code: USER_CODE } });
    expect((await finishing).envelope).toMatchObject(SIGNED_IN);
    expect(codesSent(provider)).toEqual([]);
  });
});
