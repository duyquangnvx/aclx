import { cp } from "node:fs/promises";
import http from "node:http";
import { connect } from "node:net";

import { afterEach, describe, expect, onTestFinished, test, vi } from "vitest";

import type { TestClient } from "../../testing.ts";
import type { Interrupt } from "../host/host.ts";
import { tempDir } from "./tests/files.ts";
import {
  type Answer,
  deviceCli,
  deviceClient,
  FINISH,
  granted,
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

function timeOutEachConnection(): () => void {
  const usual = http.globalAgent;
  const timedOut = Object.assign(new Error("connect ETIMEDOUT"), {
    code: "ETIMEDOUT",
    address: "192.0.2.1",
    port: 443,
  });
  const agent = new http.Agent();
  agent.createConnection = () =>
    connect({
      host: "sign-in.example",
      port: 443,
      lookup: (_host, _options, found) => {
        found(timedOut, "");
      },
    });
  http.globalAgent = agent;
  const restore = (): void => {
    http.globalAgent = usual;
  };
  onTestFinished(restore);
  return restore;
}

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

  test("is half as often after a connection that timed out, which is the network's fault", async () => {
    const provider = await startProvider(WITHOUT_INTERVAL);
    const client = await deviceClient(provider);
    await client.run(LOGIN, { now: NOW });

    const restore = timeOutEachConnection();
    const { envelope } = await client.run(FINISH, { now: NOW + 5000 });
    restore();

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: `Cannot connect to the sign-in server at ${provider.url} (ETIMEDOUT at 192.0.2.1:443)`,
        details: { cause: "network" },
        recovery: { strategy: "retry" },
      },
    });
    const polls = await pollsAt(provider, client, [{ silent: 14_000 }, { asks: 17_000 }]);
    expect(polls).toEqual([0, 1]);
  });
});

describe("two finish at once", () => {
  test.each([
    { answer: "authorization_pending", most: 3 },
    { answer: "slow_down", most: 1 },
  ])("ask as often as one does when the server says $answer", async ({ answer, most }) => {
    const provider = await startProvider({
      device: { interval: 1 },
      token: () => oauthError(answer),
    });
    const client = await deviceClient(provider);
    await client.run(LOGIN);

    const waiting = [...FINISH, "--timeout", "3500ms"];
    await Promise.all([client.run(waiting), client.run(waiting)]);

    expect(provider.polls()).toBeGreaterThan(0);
    expect(provider.polls()).toBeLessThanOrEqual(most);
  });
});

test("finish asks no sooner after one that was killed during its request", async () => {
  const config = await tempDir();
  const asLeftBehind = await tempDir();
  const provider = await startProvider({ token: () => granted({}, 1500) });
  const client = await deviceClient(provider, deviceCli(), {
    env: { POD_YARD_CONFIG_DIR: config },
  });
  await client.run(LOGIN);

  const finishing = client.run(FINISH);
  await until(() => provider.polls() === 1);
  await cp(config, asLeftBehind, { recursive: true });
  const next = await client.run([...FINISH, "--timeout", "500ms"], {
    env: { POD_YARD_CONFIG_DIR: asLeftBehind },
  });
  const pollsMeanwhile = provider.polls();
  await finishing;

  expect(next.envelope).toMatchObject({ error: { code: "DEADLINE_EXCEEDED" } });
  expect(pollsMeanwhile).toBe(1);
});
