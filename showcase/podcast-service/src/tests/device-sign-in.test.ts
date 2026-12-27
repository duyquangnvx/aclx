import { setTimeout as delay } from "node:timers/promises";

import { describe, expect, test } from "vitest";

import { ANA, createShow, get, NIGHT_TRAINS, showIn, start } from "./client.ts";
import {
  codesFor,
  errorIn,
  metadataOf,
  passSeconds,
  poll,
  post,
  tokensIn,
} from "./sign-in-client.ts";

describe("a sign-in with a device code", () => {
  test("starts with the codes, the link and how to wait", async () => {
    const service = await start();
    const { device_authorization_endpoint: endpoint } = await metadataOf(service);

    const response = await post(endpoint, { scope: "shows" });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const codes: unknown = await response.json();
    expect(codes).toEqual({
      device_code: expect.any(String) as unknown,
      user_code: expect.stringMatching(/^[B-DF-HJ-NP-TV-XZ]{4}-[B-DF-HJ-NP-TV-XZ]{4}$/u) as unknown,
      verification_uri: `${service.url}/device`,
      verification_uri_complete: expect.stringMatching(
        /^http:\/\/127\.0\.0\.1:\d+\/device\?user_code=[A-Z]{4}-[A-Z]{4}$/u,
      ) as unknown,
      expires_in: 600,
      interval: 5,
    });
  });

  test("gives tokens once the person approved, and the token reaches the account", async () => {
    const service = await start();
    const existing = await showIn(await createShow(service));
    const codes = await codesFor(service);

    const early = await poll(service, codes);
    expect(early.status).toBe(400);
    expect(await early.json()).toMatchObject({ error: "authorization_pending" });

    service.approve(codes.verification_uri_complete, ANA);
    const response = await poll(service, codes);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const tokens = await tokensIn(response);
    expect(tokens).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "shows" });
    const read = await get(service, `/shows/${existing.id}`, tokens.access_token);
    expect(await showIn(read)).toEqual(existing);
    await createShow(service, NIGHT_TRAINS, tokens.access_token);
    expect(service.writes().map(({ token }) => token)).toEqual([ANA, ANA]);
  });

  test("is told to slow down when it asks too early, for good", async () => {
    const service = await start();
    passSeconds(0);
    const codes = await codesFor(service);

    expect(await errorIn(await poll(service, codes))).toBe("authorization_pending");
    passSeconds(4);
    expect(await errorIn(await poll(service, codes))).toBe("slow_down");
    passSeconds(6);
    expect(await errorIn(await poll(service, codes))).toBe("slow_down");
    passSeconds(15);
    expect(await errorIn(await poll(service, codes))).toBe("authorization_pending");
  });

  test("is asked about as often as the test chooses", async () => {
    const service = await start({ signIns: { pollSeconds: 0.01 } });
    const codes = await codesFor(service);

    expect(codes.interval).toBe(0.01);
    expect(await errorIn(await poll(service, codes))).toBe("authorization_pending");
    await delay(20);
    expect(await errorIn(await poll(service, codes))).toBe("authorization_pending");
  });

  test("ends for good when the person denies it", async () => {
    const service = await start();
    const codes = await codesFor(service);

    service.deny(codes.verification_uri_complete);

    expect(await errorIn(await poll(service, codes))).toBe("access_denied");
    expect(await errorIn(await poll(service, codes))).toBe("access_denied");
    expect(() => service.approve(codes.verification_uri_complete, ANA)).toThrow(
      /sign-in that waits/u,
    );
  });

  test("expires, also when it was approved", async () => {
    const service = await start({ signIns: { deviceCodeSeconds: 60 } });
    passSeconds(0);
    const codes = await codesFor(service);
    expect(codes.expires_in).toBe(60);
    const approved = await codesFor(service);
    service.approve(approved.verification_uri_complete, ANA);

    passSeconds(60);

    expect(await errorIn(await poll(service, codes))).toBe("expired_token");
    expect(await errorIn(await poll(service, approved))).toBe("expired_token");
    expect(() => service.approve(codes.verification_uri_complete, ANA)).toThrow(
      /sign-in that waits/u,
    );
  });

  test("gives its tokens once, and only to the client that started it", async () => {
    const service = await start();
    const codes = await codesFor(service);
    service.approve(codes.verification_uri_complete, ANA);

    expect(await errorIn(await poll(service, codes, { client_id: "another" }))).toBe(
      "invalid_grant",
    );
    expect((await poll(service, codes)).status).toBe(200);
    expect(await errorIn(await poll(service, codes))).toBe("invalid_grant");
  });

  test("cannot be approved for an account that the service does not have", async () => {
    const service = await start();
    const codes = await codesFor(service);

    expect(() => service.approve(codes.verification_uri_complete, "token-nobody")).toThrow(
      /token of an account/u,
    );
  });

  test.each([
    ["no client", { client_id: "" }, "invalid_request"],
    ["no device code", { device_code: "" }, "invalid_request"],
    ["an unknown device code", { device_code: "nothing" }, "invalid_grant"],
    ["no grant type", { grant_type: "" }, "invalid_request"],
    ["an unknown grant type", { grant_type: "password" }, "unsupported_grant_type"],
  ])("refuses a request for tokens with %s", async (_, parameters, error) => {
    const service = await start();
    const codes = await codesFor(service);

    const response = await poll(service, codes, parameters);

    expect(response.status).toBe(400);
    expect(await errorIn(response)).toBe(error);
  });
});
