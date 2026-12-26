import { describe, expect, test, vi } from "vitest";

import type { PodcastServiceOptions } from "../index.ts";
import { ANA, get, start } from "./client.ts";
import {
  browserLink,
  codesFor,
  errorIn,
  metadataOf,
  parametersOf,
  passSeconds,
  poll,
  redeem,
  renew,
  revoke,
  signIn,
  STATE,
  tokensIn,
} from "./sign-in-client.ts";

const HOLD_MS = 300;
const ANOTHER_ISSUER = "https://another-issuer.example";

type Fault = PodcastServiceOptions["faults"][number];

describe("a sign-in with a device code", () => {
  test.each([
    ["deny-sign-in", "access_denied"],
    ["expire-sign-in", "expired_token"],
  ] as const)("ends with %s whatever the person answered", async (kind, error) => {
    const service = await start({
      faults: [{ operation: "pollDeviceSignIn", call: 2, kind }],
      signIns: { pollSeconds: 0 },
    });
    const codes = await codesFor(service);
    expect(await errorIn(await poll(service, codes))).toBe("authorization_pending");
    service.approve(codes.verification_uri_complete, ANA);

    expect(await errorIn(await poll(service, codes))).toBe(error);
    expect(await errorIn(await poll(service, codes))).toBe(error);
  });

  test("is slowed down once, and holds the client to it", async () => {
    const service = await start({
      faults: [{ operation: "pollDeviceSignIn", call: 1, kind: "slow-down" }],
      signIns: { pollSeconds: 1 },
    });
    passSeconds(0);
    const codes = await codesFor(service);

    expect(await errorIn(await poll(service, codes))).toBe("slow_down");
    passSeconds(6);
    expect(await errorIn(await poll(service, codes))).toBe("authorization_pending");
    passSeconds(5);
    expect(await errorIn(await poll(service, codes))).toBe("slow_down");
  });
});

describe("a sign-in in the browser", () => {
  test("comes back denied although the person approved it", async () => {
    const service = await start({
      faults: [{ operation: "answerBrowserSignIn", call: 1, kind: "deny-sign-in" }],
    });

    const address = service.approve(await browserLink(service), ANA);

    expect(parametersOf(address)).toMatchObject({ error: "access_denied", state: STATE });
  });

  test("comes back with a code that has expired", async () => {
    const service = await start({
      faults: [{ operation: "answerBrowserSignIn", call: 1, kind: "expire-sign-in" }],
    });

    const address = service.approve(await browserLink(service), ANA);

    expect(await errorIn(await redeem(service, address))).toBe("invalid_grant");
  });

  test.each([
    ["send-wrong-iss", { iss: ANOTHER_ISSUER }],
    ["omit-iss", {}],
  ] as const)("comes back with %s, and only the call the fault names", async (kind, iss) => {
    const service = await start({
      faults: [
        { operation: "answerBrowserSignIn", call: 1, kind },
        { operation: "answerBrowserSignIn", call: 2, kind },
      ],
    });
    const link = await browserLink(service);

    expect(parametersOf(service.approve(link, ANA))).toEqual({
      code: expect.any(String) as unknown,
      state: STATE,
      ...iss,
    });
    expect(parametersOf(service.deny(link))).toEqual({
      error: "access_denied",
      error_description: expect.any(String) as unknown,
      state: STATE,
      ...iss,
    });
    expect(parametersOf(service.approve(link, ANA))).toMatchObject({ iss: service.url });
    expect(
      await (await fetch(`${service.url}/.well-known/oauth-authorization-server`)).json(),
    ).toMatchObject({ authorization_response_iss_parameter_supported: true });
  });
});

describe("the metadata", () => {
  test("names another issuer, and is otherwise as usual", async () => {
    const service = await start({
      faults: [{ operation: "getMetadata", call: 1, kind: "send-wrong-issuer" }],
    });

    const wrong = await metadataOf(service);

    expect(wrong.issuer).toBe(ANOTHER_ISSUER);
    expect(await metadataOf(service)).toEqual({ ...wrong, issuer: service.url });
  });
});

describe("a renewal", () => {
  test("whose reply is held is applied and counted before the reply comes", async () => {
    const service = await start({
      faults: [
        { operation: "renewTokens", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
      ],
    });
    const { refresh_token: refreshToken } = await signIn(service);
    const replied = vi.fn<() => void>();

    const reply = renew(service, refreshToken).finally(replied);
    await vi.waitFor(() => expect(service.renewals()).toBe(1));
    expect(replied).not.toHaveBeenCalled();

    const renewed = await tokensIn(await reply);
    expect((await get(service, "/shows", renewed.access_token)).status).toBe(200);
  });

  test("whose reply is lost leaves only a refresh token that was used", async () => {
    const service = await start({
      faults: [{ operation: "renewTokens", call: 1, kind: "drop-reply" }],
    });
    const { refresh_token: refreshToken } = await signIn(service);

    await expect(renew(service, refreshToken)).rejects.toThrow(TypeError);

    expect(service.renewals()).toBe(1);
    expect(await errorIn(await renew(service, refreshToken))).toBe("invalid_grant");
  });
});

test.each<[string, Fault]>([
  ["is lost", { operation: "revokeToken", call: 1, kind: "drop-request" }],
  ["meets a busy service", { operation: "revokeToken", call: 1, kind: "be-unavailable" }],
])("a revocation that %s ends nothing and is not counted", async (_, fault) => {
  const service = await start({ faults: [fault] });
  const tokens = await signIn(service);

  await revoke(service, tokens.refresh_token).catch((error: unknown) => {
    if (!(error instanceof TypeError)) throw error;
  });

  expect(service.revocations()).toBe(0);
  expect((await get(service, "/shows", tokens.access_token)).status).toBe(200);
});
