import type { RequestListener } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, onTestFinished, test, vi } from "vitest";
import { z } from "zod";

import { holdTheClock, hurryTheClock } from "../../tests/clock.ts";
import { writing } from "../../tests/client-cli.ts";
import { answering, drop, inTurn, readShows, SAME_SHOW } from "./tests/answers.ts";
import { type Interrupt, runRead, runWrite, startService } from "./tests/service.ts";

function timesOf(answer: RequestListener) {
  const times: number[] = [];
  const service = startService((request, response) => {
    times.push(performance.now());
    answer(request, response);
  });
  const waits = () => times.slice(1).map((time, index) => time - (times[index] ?? 0));
  return { service, waits };
}

describe("the wait before a resend", () => {
  test("is about 250 ms and then about a second", async () => {
    hurryTheClock(5);
    const { service, waits } = timesOf(drop);

    await runRead((await service).url, readShows);

    const [first = 0, second = 0, ...more] = waits();
    expect(first).toBeGreaterThanOrEqual(200);
    expect(first).toBeLessThan(800);
    expect(second).toBeGreaterThanOrEqual(800);
    expect(second).toBeLessThan(2000);
    expect(more).toEqual([]);
  });

  test.each([
    { form: "seconds", headers: { "retry-after": "2" } },
    {
      form: "a date",
      headers: {
        date: "Sun, 06 Nov 1994 08:49:37 GMT",
        "retry-after": "Sun, 06 Nov 1994 08:49:39 GMT",
      },
    },
  ])("is what the service asks for in $form", async ({ headers }) => {
    hurryTheClock();
    const { service, waits } = timesOf(answering(503, headers));

    await runRead((await service).url, readShows);

    expect(waits()).toHaveLength(2);
    expect(Math.min(...waits())).toBeGreaterThanOrEqual(2000);
  });

  test("is not made when the service asks for more than 5 seconds", async () => {
    holdTheClock();
    const { url, received } = await startService(answering(429, { "retry-after": "6" }));

    const { envelope } = await runRead(url, readShows);

    expect(envelope).toMatchObject({
      error: { code: "RATE_LIMITED", details: { retryAfterMs: 6000 } },
    });
    expect(received).toHaveLength(1);
  });

  test("is not made when all waits together would be longer than 5 seconds", async () => {
    hurryTheClock();
    const { url, received } = await startService(answering(429, { "retry-after": "3" }));

    const { envelope } = await runRead(url, readShows);

    expect(envelope).toMatchObject({
      error: { code: "RATE_LIMITED", details: { retryAfterMs: 3000 } },
    });
    expect(received).toHaveLength(2);
  });

  test("varies between requests that failed together, and leaves Node no warning", async () => {
    const warnings: Error[] = [];
    const collect = (warning: Error) => warnings.push(warning);
    // oxlint-disable-next-line eslint/no-restricted-globals -- Node reports its warnings on `process` alone.
    const node = process;
    node.on("warning", collect);
    onTestFinished(() => void node.off("warning", collect));
    hurryTheClock(5);
    const AT_THE_SAME_TIME = 15;
    const again: number[] = [];
    const seen = new Set<string>();
    const { url, received } = await startService((request, response) => {
      const { url: path = "" } = request;
      if (seen.has(path)) again.push(performance.now());
      response.writeHead(seen.has(path) ? 200 : 503).end("{}");
      seen.add(path);
    });

    const { envelope } = await runRead(url, async (service) => {
      const all = Array.from({ length: AT_THE_SAME_TIME }, async (_, index) =>
        service.read({ path: ["shows", String(index)], reply: z.json() }),
      );
      return (await Promise.all(all)).filter(({ ok }) => ok).length;
    });

    expect(envelope).toMatchObject({ ok: true, data: AT_THE_SAME_TIME });
    expect(received).toHaveLength(2 * AT_THE_SAME_TIME);
    expect(new Set(again).size).toBeGreaterThan(1);
    expect(warnings).toEqual([]);
  });
});

describe("the time limit of a request", () => {
  const client = { timeoutMs: 2000 };

  test("covers all tries together", async () => {
    hurryTheClock(1);
    const { url, received } = await inTurn(
      (request, response) => {
        vi.advanceTimersByTime(600);
        answering(500)(request, response);
      },
      () => vi.advanceTimersByTime(1400),
    );

    const { envelope } = await runWrite(url, writing(SAME_SHOW), { client });

    expect(envelope).toMatchObject({
      error: {
        message:
          "The Podcast service did not reply within 2000 ms. The request was tried 2 times, and may or may not have been carried out",
        outcome: "unknown",
        details: { cause: "timeout" },
      },
    });
    expect(received).toHaveLength(2);
  });

  test("returns the failure at once when it leaves no time for the wait", async () => {
    holdTheClock();
    const { url, received } = await startService(answering(503, { "retry-after": "2" }));

    const { envelope } = await runRead(url, readShows, { client });

    expect(envelope).toMatchObject({
      error: { message: "The Podcast service cannot answer now (status 503)" },
    });
    expect(received).toHaveLength(1);
  });

  test("returns the failure at once when it leaves less than the try before took", async () => {
    hurryTheClock(1);
    const { url, received } = await startService((request, response) => {
      vi.advanceTimersByTime(1100);
      answering(503)(request, response);
    });

    const { envelope } = await runWrite(url, writing(SAME_SHOW), {
      client: { ...client, notAppliedStatuses: [503] },
    });

    expect(envelope).toMatchObject({
      error: {
        message: "The Podcast service cannot answer now (status 503)",
        outcome: "not_applied",
      },
    });
    expect(received).toHaveLength(1);
  });

  test("sends nothing when it ran out by the end of the wait", async () => {
    holdTheClock();
    const { url, received } = await startService(answering(503, { "retry-after": "1" }));

    const running = runRead(url, readShows, { client });
    await untilItWaits(received);
    vi.advanceTimersByTime(2500);
    const { envelope } = await running;

    expect(envelope).toMatchObject({
      error: { message: "The Podcast service cannot answer now (status 503)" },
    });
    expect(received).toHaveLength(1);
  });
});

const REPLY_READ_MS = 200;

async function untilItWaits(received: readonly unknown[]): Promise<void> {
  while (received.length === 0) await sleep(1);
  await sleep(REPLY_READ_MS);
}

describe("a Run that is stopped during a wait", () => {
  const BUSY = "The Podcast service cannot answer now (status 503)";
  const STOPPED = "The Run was stopped before the request was sent again";

  test.each([
    {
      by: "--timeout",
      argv: ["--timeout", "2s"],
      stop: () => void vi.advanceTimersByTime(2000),
      code: "DEADLINE_EXCEEDED",
      cause: "The limit of --timeout 2s ran out",
    },
    {
      by: "an Interrupt",
      argv: [],
      stop: (interrupt: Interrupt) => {
        interrupt("SIGINT");
      },
      code: "CANCELLED",
      cause: "SIGINT interrupted the Run",
    },
  ])("by $by ends at once and sends nothing more", async ({ argv, stop, code, cause }) => {
    holdTheClock();
    const interrupts = Promise.withResolvers<Interrupt>();
    const { url, received } = await startService(answering(503, { "retry-after": "4" }));

    const running = runWrite(url, writing(SAME_SHOW), { argv, interrupts: interrupts.resolve });
    await untilItWaits(received);
    stop(await interrupts.promise);
    const { envelope } = await running;
    const timersLeft = vi.getTimerCount();
    vi.advanceTimersByTime(10_000);
    await sleep(REPLY_READ_MS);

    expect(envelope).toMatchObject({
      error: {
        code,
        message: `${cause}. ${BUSY}, so the request may or may not have been carried out. ${STOPPED}`,
        outcome: "unknown",
      },
    });
    expect(timersLeft).toBe(0);
    expect(received).toHaveLength(1);
  });
});
