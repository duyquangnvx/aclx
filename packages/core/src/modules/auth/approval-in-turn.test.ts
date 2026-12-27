import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, describe, expect, test, vi } from "vitest";

import type { Interrupt } from "../host/host.ts";
import {
  answered,
  codesSent,
  linkIn,
  type Page,
  redirectUriIn,
  SIGNED_IN,
  type Started,
  started,
  visit,
} from "./tests/browser.ts";
import { FINISH, LOGIN, until } from "./tests/provider.ts";

const EXPIRED = { now: Date.UTC(2027, 0, 1) };
const LONGER_THAN_A_PAGE_GETS_MS = 1500;
const LONGEST_WAIT_FOR_A_TURN_MS = 30_000;
const SOON_MS = 50;

afterEach(() => {
  vi.useRealTimers();
});

type Signed = Started & { readonly holdTurn: () => Promise<() => void> };

async function signedInWithNewLink(): Promise<Signed> {
  const { promise: released, resolve: release } = Promise.withResolvers<undefined>();
  const begun = await started({ renewal: async () => released });
  const { provider, client } = begun;
  await answered(begun, provider.allow(begun.link));
  const link = linkIn(await client.run(LOGIN));
  const holdTurn = async (): Promise<() => void> => {
    void client.run(["list"], EXPIRED);
    await until(() => provider.renewals() === 1);
    return () => {
      release(undefined);
    };
  };
  return { provider, client, link, holdTurn };
}

describe("an approval that arrives while another call has the turn", () => {
  test("is stored once the turn is free, and only then has its page, however long that took", async () => {
    const { provider, client, link, holdTurn } = await signedInWithNewLink();
    const pages: Page[] = [];

    const finishing = client.run(FINISH);
    await visit(redirectUriIn(link));
    const release = await holdTurn();
    const visiting = visit(provider.allow(link)).then((page) => pages.push(page));
    await sleep(LONGER_THAN_A_PAGE_GETS_MS);
    const early = [...pages];
    release();
    await visiting;

    expect((await finishing).envelope).toMatchObject(SIGNED_IN);
    expect(early).toEqual([]);
    expect(pages).toMatchObject([{ status: 200 }]);
    expect(pages[0]?.text).toContain("pod-yard has your approval");
    expect(codesSent(provider)).toHaveLength(2);
  });

  test("is stored also when the Run is stopped meanwhile, which answers without waiting for that", async () => {
    const { provider, client, link, holdTurn } = await signedInWithNewLink();
    const interrupt = Promise.withResolvers<(signal: Interrupt) => void>();

    const finishing = client.run(FINISH, { interrupts: interrupt.resolve });
    await visit(redirectUriIn(link));
    const release = await holdTurn();
    const visiting = visit(provider.allow(link));
    await visit(redirectUriIn(link));
    (await interrupt.promise)("SIGINT");
    await sleep(LONGER_THAN_A_PAGE_GETS_MS);
    release();
    const page = await visiting;
    const stopped = await finishing;
    const finished = await client.run(FINISH);

    expect(stopped.envelope).toMatchObject({
      error: { code: "CANCELLED", message: "SIGINT interrupted the Run" },
    });
    expect(page.text).toContain("pod-yard has your approval");
    expect(finished.envelope).toMatchObject(SIGNED_IN);
  });

  test("is not taken when the turn does not come, and counts when its page is loaded again", async () => {
    const { provider, client, link, holdTurn } = await signedInWithNewLink();
    const address = provider.allow(link);
    const pages: Page[] = [];

    const finishing = client.run(FINISH);
    await visit(redirectUriIn(link));
    const release = await holdTurn();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const visiting = visit(address).then((page) => pages.push(page));
    while (pages.length === 0) {
      vi.advanceTimersByTime(LONGEST_WAIT_FOR_A_TURN_MS);
      await sleep(SOON_MS);
    }
    await visiting;
    vi.useRealTimers();
    const blocked = await finishing;
    release();
    const [finished] = await answered({ provider, client, link }, address);

    expect(blocked.envelope).toMatchObject({
      error: { code: "UNAVAILABLE", outcome: "not_applied", recovery: { strategy: "retry" } },
    });
    expect(pages[0]?.status).toBe(503);
    expect(pages[0]?.text).toContain("Your approval was not taken");
    expect(pages[0]?.text).toContain("load this page again");
    expect(finished.envelope).toMatchObject(SIGNED_IN);
  });
});
