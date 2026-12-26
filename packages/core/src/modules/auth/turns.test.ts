import { describe, expect, test } from "vitest";

import {
  deviceClient,
  LOGIN,
  LOGOUT,
  type Provider,
  signedInClient,
  startProvider,
  until,
  USER_CODE,
} from "./tests/provider.ts";

const EXPIRED = { now: Date.UTC(2027, 0, 1) };
const SHORTLY = ["--timeout", "1s"];

type Held = { readonly provider: Provider; readonly release: () => void };

async function holdingProvider(): Promise<Held> {
  const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
  const provider = await startProvider({
    renewal: async (renewal) => (renewal === 1 ? released : undefined),
  });
  return { provider, release: () => release(undefined) };
}

describe("a renewal that is under way", () => {
  test("is waited for by another Run, which then uses the new token", async () => {
    const { provider, release } = await holdingProvider();
    const client = await signedInClient(provider);

    const first = client.run(["list"], EXPIRED);
    await until(() => provider.renewals() === 1);
    const stopped = await client.run(["list", ...SHORTLY], EXPIRED);
    const second = client.run(["list"], EXPIRED);
    release();
    const both = await Promise.all([first, second]);

    expect(stopped.envelope).toMatchObject({
      error: {
        code: "DEADLINE_EXCEEDED",
        outcome: "not_started",
        recovery: { strategy: "retry" },
      },
    });
    for (const { envelope } of both) expect(envelope).toMatchObject({ ok: true });
    expect(provider.renewals()).toBe(1);
  });

  const NEW_REFRESH_TOKEN = "refresh-W8ub-1";
  const WITH_TOKEN = { stdin: "access-Given", ...EXPIRED };

  test.each([
    { argv: LOGOUT, options: EXPIRED, revoked: [NEW_REFRESH_TOKEN], after: { ok: false } },
    {
      argv: ["self", "profile", "delete", "live", "--yes"],
      options: EXPIRED,
      revoked: [NEW_REFRESH_TOKEN],
      after: { ok: false },
    },
    {
      argv: [...LOGIN, "--token-file", "-"],
      options: WITH_TOKEN,
      revoked: [],
      after: { ok: true },
    },
    { argv: LOGIN, options: EXPIRED, revoked: [], after: { ok: true } },
  ])(
    "is waited for by $argv, which then starts from the new tokens",
    async ({ argv, options, revoked, after }) => {
      const { provider, release } = await holdingProvider();
      const client = await signedInClient(provider);

      const renewing = client.run(["list"], EXPIRED);
      await until(() => provider.renewals() === 1);
      const stopped = await client.run([...argv, ...SHORTLY], options);
      const waiting = client.run(argv, options);
      release();
      const [renewed, waited] = await Promise.all([renewing, waiting]);
      const later = await client.run(["list"], EXPIRED);

      expect(stopped.envelope).toMatchObject({
        error: { code: "DEADLINE_EXCEEDED", outcome: "not_applied" },
      });
      expect(renewed.envelope).toMatchObject({ ok: true });
      expect(waited.envelope).toMatchObject({ ok: true });
      expect(later.envelope).toMatchObject(after);
      const spent = provider.received.filter(({ path }) => path === "/revoke");
      expect(spent.map(({ form }) => form["token"])).toEqual(revoked);
      expect(provider.renewals()).toBe(1);
    },
  );

  test("leaves the Project Profile alone when a delete stops waiting for it", async () => {
    const { provider, release } = await holdingProvider();
    const client = await signedInClient(provider);
    const remove = ["self", "profile", "delete", "live", "--yes"];
    await client.run(["self", "profile", "bind", "live"]);

    const renewing = client.run(["list"], EXPIRED);
    await until(() => provider.renewals() === 1);
    await client.run([...remove, ...SHORTLY]);
    release();
    await renewing;
    const removed = await client.run(remove);

    expect(removed.envelope).toMatchObject({ ok: true, data: { projectProfilesRemoved: 1 } });
  });
});

test("two logins at once give the same link", async () => {
  const provider = await startProvider();
  const client = await deviceClient(provider);

  const both = await Promise.all([client.run(LOGIN), client.run(LOGIN)]);

  const devices = provider.received.filter(({ path }) => path === "/device_authorization");
  expect(devices).toHaveLength(1);
  for (const { envelope } of both) {
    expect(envelope).toMatchObject({ ok: true, data: { code: USER_CODE } });
  }
});
