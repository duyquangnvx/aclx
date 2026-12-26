import { describe, expect, test } from "vitest";

import type { PodcastService } from "../index.ts";
import { ANA, BEN, createShow, get, start } from "./client.ts";
import {
  browserLink,
  codesFor,
  errorIn,
  passSeconds,
  renew,
  revoke,
  signIn,
  tokensIn,
} from "./sign-in-client.ts";

describe("an access token from a sign-in", () => {
  test("is a 401 that says so once it has expired, while the account's fixed token goes on", async () => {
    const service = await start({ signIns: { accessTokenSeconds: [60] } });
    passSeconds(0);
    const tokens = await signIn(service);
    expect(tokens.expires_in).toBe(60);
    expect((await get(service, "/shows", tokens.access_token)).status).toBe(200);

    passSeconds(60);

    const expired = await get(service, "/shows", tokens.access_token);
    expect(expired.status).toBe(401);
    expect(expired.headers.get("www-authenticate")).toBe('Bearer error="invalid_token"');
    expect((await get(service, "/shows", ANA)).status).toBe(200);
  });

  test("lives as long as the test chooses for each one in turn", async () => {
    const service = await start({ signIns: { accessTokenSeconds: [1, 60] } });

    const first = await signIn(service);
    const second = await tokensIn(await renew(service, first.refresh_token));
    const third = await tokensIn(await renew(service, second.refresh_token));

    expect([first, second, third].map((tokens) => tokens.expires_in)).toEqual([1, 60, 60]);
  });

  test("reaches the same Shows and Episodes as the account's fixed token", async () => {
    const createdAt = "2026-03-01T08:00:00.000Z";
    const show = { id: "show_tide", title: "Tide", description: "", followerCount: 1, createdAt };
    const episode = {
      id: "episode_ferry",
      title: "Ferry",
      description: "",
      showId: show.id,
      hasCover: false,
      audio: Uint8Array.of(1),
      audioStatus: "ready" as const,
      createdAt,
    };
    const service = await start({
      accounts: [{ token: ANA, senderEmailVerified: true, shows: [show], episodes: [episode] }],
    });
    const { access_token: token } = await signIn(service);

    for (const [path, id] of [
      ["/shows", show.id],
      ["/episodes", episode.id],
    ] as const) {
      const signedIn: unknown = await (await get(service, path, token)).json();
      expect(signedIn).toMatchObject({ items: [{ id }] });
      expect(signedIn).toEqual(await (await get(service, path, ANA)).json());
    }
  });

  test("reaches only the account that approved", async () => {
    const service = await start();
    await createShow(service, undefined, BEN);
    const tokens = await signIn(service);

    const shows = await get(service, "/shows", tokens.access_token);

    expect(await shows.json()).toEqual({ items: [], nextCursor: null });
  });

  test("of one service is refused by another that runs at the same time", async () => {
    const [one, other] = await Promise.all([start(), start()]);
    const tokens = await signIn(one);

    expect((await get(one, "/shows", tokens.access_token)).status).toBe(200);
    expect((await get(other, "/shows", tokens.access_token)).status).toBe(401);
    expect(await errorIn(await renew(other, tokens.refresh_token))).toBe("invalid_grant");
    await revoke(other, tokens.refresh_token);
    expect((await get(one, "/shows", tokens.access_token)).status).toBe(200);
  });
});

test.each([
  ["browser", browserLink],
  [
    "device",
    async (service: PodcastService) => (await codesFor(service)).verification_uri_complete,
  ],
])("a sign-in by %s can only be approved at its own service", async (_, linkOf) => {
  const [one, other] = await Promise.all([start(), start()]);
  const link = await linkOf(one);

  expect(() => other.approve(link, ANA)).toThrow(/link of the service at/u);
});

describe("a renewal", () => {
  test("gives a new access token and a new refresh token, and is counted", async () => {
    const service = await start();
    const first = await signIn(service);
    expect(service.renewals()).toBe(0);

    const response = await renew(service, first.refresh_token);

    expect(response.status).toBe(200);
    const second = await tokensIn(response);
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(second.access_token).not.toBe(first.access_token);
    expect((await get(service, "/shows", second.access_token)).status).toBe(200);
    expect(service.renewals()).toBe(1);
  });

  test("with a refresh token that was used before ends the whole grant", async () => {
    const service = await start();
    const untouched = await signIn(service);
    const first = await signIn(service);
    const second = await tokensIn(await renew(service, first.refresh_token));

    const again = await renew(service, first.refresh_token);

    expect(again.status).toBe(400);
    expect(await errorIn(again)).toBe("invalid_grant");
    expect((await get(service, "/shows", second.access_token)).status).toBe(401);
    expect(await errorIn(await renew(service, second.refresh_token))).toBe("invalid_grant");
    expect((await get(service, "/shows", untouched.access_token)).status).toBe(200);
    expect(service.renewals()).toBe(1);
    expect(service.revocations()).toBe(0);
  });

  test.each([
    ["another client", { client_id: "another" }, "invalid_grant"],
    ["an unknown refresh token", { refresh_token: "nothing" }, "invalid_grant"],
    ["no refresh token", { refresh_token: "" }, "invalid_request"],
  ])("is refused for %s, and the sign-in goes on", async (_, parameters, error) => {
    const service = await start();
    const tokens = await signIn(service);

    const refused = await renew(service, tokens.refresh_token, parameters);

    expect(refused.status).toBe(400);
    expect(await errorIn(refused)).toBe(error);
    expect(service.renewals()).toBe(0);
    expect((await renew(service, tokens.refresh_token)).status).toBe(200);
  });

  test("is refused for an access token", async () => {
    const service = await start();
    const tokens = await signIn(service);

    expect(await errorIn(await renew(service, tokens.access_token))).toBe("invalid_grant");
  });
});

describe("a revocation", () => {
  test.each(["refresh_token", "access_token"] as const)(
    "of the %s ends the sign-in, and is counted",
    async (kind) => {
      const service = await start();
      const tokens = await signIn(service);

      const response = await revoke(service, tokens[kind], { token_type_hint: kind });

      expect(response.status).toBe(200);
      const refused = await get(service, "/shows", tokens.access_token);
      expect(refused.status).toBe(401);
      expect(refused.headers.get("www-authenticate")).toBe('Bearer error="invalid_token"');
      expect(await errorIn(await renew(service, tokens.refresh_token))).toBe("invalid_grant");
      expect(service.revocations()).toBe(1);
    },
  );

  test("of a token that ended or never was is a 200 that is not counted", async () => {
    const service = await start();
    const tokens = await signIn(service);
    await revoke(service, tokens.refresh_token);

    for (const token of [tokens.refresh_token, tokens.access_token, "nothing", ANA]) {
      const response = await revoke(service, token, { token_type_hint: "unheard-of" });
      expect(response.status).toBe(200);
    }

    expect(service.revocations()).toBe(1);
    expect((await get(service, "/shows", ANA)).status).toBe(200);
  });

  test.each([
    ["without a token", { token: "" }, "invalid_request"],
    ["without a client", { client_id: "" }, "invalid_request"],
    ["by another client", { client_id: "another" }, "invalid_grant"],
  ])("%s is refused, and the sign-in goes on", async (_, parameters, error) => {
    const service = await start();
    const tokens = await signIn(service);

    const refused = await revoke(service, tokens.refresh_token, parameters);

    expect(refused.status).toBe(400);
    expect(await errorIn(refused)).toBe(error);
    expect((await get(service, "/shows", tokens.access_token)).status).toBe(200);
    expect(service.revocations()).toBe(0);
  });
});
