import { afterEach, describe, expect, test, vi } from "vitest";

import type { TestClient } from "../../testing.ts";
import type { Interrupt } from "../host/host.ts";
import {
  type Answer,
  deviceClient,
  FINISH,
  LOGIN,
  oauthError,
  type Provider,
  startProvider,
  until,
} from "./tests/provider.ts";

const NOW = Date.UTC(2026, 0, 1);

afterEach(() => {
  vi.useRealTimers();
});

type AtMs = { readonly silent: number } | { readonly asks: number };

async function pollsAt(
  provider: Provider,
  client: TestClient,
  startsMs: readonly AtMs[],
): Promise<readonly number[]> {
  const polls: number[] = [];
  for (const start of startsMs) {
    if ("silent" in start) {
      await client.run([...FINISH, "--timeout", "300ms"], { now: NOW + start.silent });
    } else {
      const before = provider.polls();
      const interrupt = Promise.withResolvers<(signal: Interrupt) => void>();
      const now = NOW + start.asks;
      const finishing = client.run(FINISH, { now, interrupts: interrupt.resolve });
      await until(() => provider.polls() > before);
      (await interrupt.promise)("SIGINT");
      await finishing;
    }
    polls.push(provider.polls());
  }
  return polls;
}

const pending = (): Answer => oauthError("authorization_pending");

const slowTwice = (poll: number): Answer => (poll <= 2 ? oauthError("slow_down") : pending());

describe("how often finish asks", () => {
  const WITHOUT_INTERVAL = { device: { interval: undefined } };

  test("is every 5 seconds when the server names no interval, over all calls", async () => {
    const provider = await startProvider({ ...WITHOUT_INTERVAL, token: pending });
    const client = await deviceClient(provider);
    await client.run(LOGIN, { now: NOW });

    const polls = await pollsAt(provider, client, [
      { silent: 0 },
      { silent: 4000 },
      { asks: 5000 },
      { silent: 9000 },
      { asks: 10_500 },
    ]);

    expect(polls).toEqual([0, 0, 1, 1, 2]);
  });

  test("is 5 seconds less often after each slow_down, and stays so", async () => {
    const provider = await startProvider({ ...WITHOUT_INTERVAL, token: slowTwice });
    const client = await deviceClient(provider);
    await client.run(LOGIN, { now: NOW });

    const polls = await pollsAt(provider, client, [
      { asks: 5000 },
      { silent: 14_000 },
      { asks: 15_500 },
      { silent: 29_500 },
      { asks: 31_000 },
      { silent: 45_000 },
      { asks: 47_000 },
    ]);

    expect(polls).toEqual([1, 1, 2, 2, 3, 3, 4]);
  });

  test("is half as often after a request that timed out", async () => {
    const provider = await startProvider({
      ...WITHOUT_INTERVAL,
      token: (poll) => (poll === 1 ? "hang" : undefined),
    });
    const client = await deviceClient(provider);
    await client.run(LOGIN, { now: NOW });

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const finishing = client.run(FINISH, { now: NOW + 5000 });
    await vi.waitFor(() => {
      expect(provider.polls()).toBe(1);
    });
    await vi.advanceTimersByTimeAsync(10_000);
    const late = await finishing;
    vi.useRealTimers();

    expect(late.envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        details: { cause: "timeout" },
        recovery: { strategy: "retry" },
      },
    });
    const polls = await pollsAt(provider, client, [{ silent: 24_000 }, { asks: 27_000 }]);

    expect(polls).toEqual([1, 2]);
  });
});
