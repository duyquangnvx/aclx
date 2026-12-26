import { describe, expect, test } from "vitest";

import { ANA, createShow, get, showIn, start } from "./client.ts";
import {
  browserLink,
  errorIn,
  parametersOf,
  passSeconds,
  redeem,
  REDIRECT_URI,
  STATE,
  tokensIn,
} from "./sign-in-client.ts";

describe("a sign-in in the browser", () => {
  test("sends the browser back with a code, the state and the issuer, and the code gives tokens", async () => {
    const service = await start();
    const existing = await showIn(await createShow(service));

    const address = service.approve(await browserLink(service), ANA);

    expect(address.startsWith(`${REDIRECT_URI}?`)).toBe(true);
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

    expect(address.startsWith(`${REDIRECT_URI}?`)).toBe(true);
    expect(parametersOf(address)).toEqual({
      error: "access_denied",
      error_description: expect.any(String) as unknown,
      state: STATE,
      iss: service.url,
    });
  });

  test.each([
    "http://127.0.0.1:1/",
    "http://127.0.0.1:65535/callback/2?kept=yes",
    "http://[::1]:50123/callback",
  ])("goes back to any port and path on a loopback address: %s", async (redirectUri) => {
    const service = await start();
    const link = await browserLink(service, { redirect_uri: redirectUri });

    const address = service.approve(link, ANA);

    const [sent, asked] = [new URL(address), new URL(redirectUri)];
    expect(sent.origin + sent.pathname).toBe(asked.origin + asked.pathname);
    expect(parametersOf(address)).toMatchObject(parametersOf(redirectUri));
    const response = await redeem(service, address, { redirect_uri: redirectUri });
    expect(response.status).toBe(200);
  });

  test.each([
    ["no address", ""],
    ["a name for the loopback address", "http://localhost:50123/callback"],
    ["another machine", "http://192.0.2.1:50123/callback"],
    ["another scheme", "https://127.0.0.1:50123/callback"],
    ["a fragment", "http://127.0.0.1:50123/callback#top"],
    ["no URL", "callback"],
  ])("never sends the browser to %s", async (_, redirectUri) => {
    const service = await start();
    const link = await browserLink(service, { redirect_uri: redirectUri });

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
    expect(address.startsWith(`${REDIRECT_URI}?`)).toBe(true);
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
    ["another redirect_uri", { redirect_uri: `${REDIRECT_URI}/` }, "invalid_grant"],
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
