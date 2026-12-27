import { describe, expect, test } from "vitest";

import { ANA, createShow, get, showIn, start } from "./client.ts";
import {
  browserLink,
  errorIn,
  parametersOf,
  passSeconds,
  redeem,
  redirectUriOf,
  STATE,
  tokensIn,
} from "./sign-in-client.ts";

describe("a sign-in in the browser", () => {
  test("sends the browser back with a code, the state and the issuer, and the code gives tokens", async () => {
    const service = await start();
    const existing = await showIn(await createShow(service));

    const address = service.approve(await browserLink(service), ANA);

    expect(address.startsWith(`${redirectUriOf(service)}?`)).toBe(true);
    expect(parametersOf(address)).toEqual({
      code: expect.stringMatching(/^\S{20,}$/u) as unknown,
      state: STATE,
      iss: service.url,
    });
    const response = await redeem(service, address);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const tokens = await tokensIn(response);
    expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "shows" });
    const read = await get(service, `/shows/${existing.id}`, tokens.access_token);
    expect(await showIn(read)).toEqual(existing);
  });

  test("sends the browser back with access_denied when the person denies it", async () => {
    const service = await start();

    const address = service.deny(await browserLink(service));

    expect(address.startsWith(`${redirectUriOf(service)}?`)).toBe(true);
    expect(parametersOf(address)).toEqual({
      error: "access_denied",
      error_description: expect.any(String) as unknown,
      state: STATE,
      iss: service.url,
    });
  });

  test.each([1, 443, 65_535])("goes back to the registered address on port %i", async (port) => {
    const service = await start();
    const redirectUri = redirectUriOf(service, port);
    const link = await browserLink(service, { redirect_uri: redirectUri });

    const address = service.approve(link, ANA);

    expect(address.startsWith(`${redirectUri}?`)).toBe(true);
    const response = await redeem(service, address, { redirect_uri: redirectUri });
    expect(response.status).toBe(200);
  });

  test("gives no tokens for the registered address on another port than the browser went to", async () => {
    const service = await start();
    const address = service.approve(await browserLink(service), ANA);

    const response = await redeem(service, address, {
      redirect_uri: redirectUriOf(service, 50_124),
    });

    expect(await errorIn(response)).toBe("invalid_grant");
  });

  test.each([
    ["nothing left of it", () => ""],
    ["only its path", () => "callback"],
    ["a longer path", (registered: string) => `${registered}/1`],
    ["a slash at the end", (registered: string) => `${registered}/`],
    ["another path", (registered: string) => registered.replace("callback", "Callback")],
    ["the path of another server", (registered: string) => registered.replace(/\d+$/u, "1")],
    ["a query", (registered: string) => `${registered}?kept=yes`],
    ["a fragment", (registered: string) => `${registered}#top`],
    ["a user", (registered: string) => registered.replace("//", "//ana@")],
    ["a port that is none", (registered: string) => registered.replace("50123", "99999")],
    ["a name for it", (registered: string) => registered.replace("127.0.0.1", "localhost")],
    ["the IPv6 address", (registered: string) => registered.replace("127.0.0.1", "[::1]")],
    ["another machine", (registered: string) => registered.replace("127.0.0.1", "192.0.2.1")],
    ["another scheme", (registered: string) => registered.replace("http:", "https:")],
  ])("never sends the browser to the registered address with %s", async (_, change) => {
    const service = await start();
    const link = await browserLink(service, { redirect_uri: change(redirectUriOf(service)) });

    const response = await fetch(link, { redirect: "manual" });

    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
    expect(await response.text()).toContain("redirect_uri");
    expect(() => service.approve(link, ANA)).toThrow(/redirect_uri/u);
  });

  test.each([
    ["without a challenge", { code_challenge: "" }, "invalid_request"],
    ["with a plain challenge", { code_challenge_method: "plain" }, "invalid_request"],
    ["without a challenge method", { code_challenge_method: "" }, "invalid_request"],
    ["with a challenge that is no SHA-256", { code_challenge: "short" }, "invalid_request"],
    ["for a token", { response_type: "token" }, "unsupported_response_type"],
  ])("goes back with an error for a request %s", async (_, parameters, error) => {
    const service = await start();
    const link = await browserLink(service, parameters);

    const response = await fetch(link, { redirect: "manual" });

    expect(response.status).toBe(303);
    const address = response.headers.get("location") ?? "";
    expect(address.startsWith(`${redirectUriOf(service)}?`)).toBe(true);
    expect(parametersOf(address)).toEqual({
      error,
      error_description: expect.any(String) as unknown,
      state: STATE,
      iss: service.url,
    });
    expect(service.approve(link, ANA)).toBe(address);
  });

  test("goes back with an error for a request that gives a parameter twice", async () => {
    const service = await start();

    const address = service.approve(`${await browserLink(service)}&scope=shows`, ANA);

    expect(parametersOf(address)).toMatchObject({ error: "invalid_request" });
  });

  test.each([
    ["another verifier", { code_verifier: "a".repeat(43) }, "invalid_grant"],
    ["no verifier", { code_verifier: "" }, "invalid_request"],
    ["another redirect_uri", { redirect_uri: "http://127.0.0.1:50123/callback" }, "invalid_grant"],
    ["no redirect_uri", { redirect_uri: "" }, "invalid_request"],
    ["another client", { client_id: "another" }, "invalid_grant"],
    ["an unknown code", { code: "nothing" }, "invalid_grant"],
  ])("gives no tokens for %s", async (_, parameters, error) => {
    const service = await start();
    const address = service.approve(await browserLink(service), ANA);

    const response = await redeem(service, address, parameters);

    expect(response.status).toBe(400);
    expect(await errorIn(response)).toBe(error);
  });

  test("takes a code once, and ends what it gave when the code comes again", async () => {
    const service = await start();
    const address = service.approve(await browserLink(service), ANA);
    const tokens = await tokensIn(await redeem(service, address));

    const again = await redeem(service, address);

    expect(await errorIn(again)).toBe("invalid_grant");
    expect((await get(service, "/shows", tokens.access_token)).status).toBe(401);
  });

  test("gives a code that lives as long as the test chooses", async () => {
    const service = await start({ signIns: { authorizationCodeSeconds: 30 } });
    passSeconds(0);
    const address = service.approve(await browserLink(service), ANA);

    passSeconds(30);

    expect(await errorIn(await redeem(service, address))).toBe("invalid_grant");
  });
});
