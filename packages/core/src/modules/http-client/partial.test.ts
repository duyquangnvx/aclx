import { beforeEach, expect, test } from "vitest";
import { z } from "zod";

import { type HttpClient, httpFail } from "../../http.ts";
import { next } from "../../index.ts";
import { hurryTheClock } from "../../tests/clock.ts";
import { runWrite, startService } from "./tests/service.ts";

beforeEach(() => {
  hurryTheClock();
});

const CREATED = "Created the Draft episode_new. Not known to be done: set the cover.";
const LOOK = next("status", {});
const CHECK = { command: "pod-yard status", argv: ["pod-yard", "status"] };

async function publish(service: HttpClient) {
  const created = await service.write({ method: "POST", path: ["episodes"], reply: z.json() });
  if (!created.ok) return httpFail(created, { command: LOOK });
  const covered = await service.write({ method: "PUT", path: ["cover"], reply: z.json() });
  if (!covered.ok) return httpFail(covered, { partial: CREATED, command: LOOK });
  return covered.value;
}

async function startRefusingTheSecond(status: number): Promise<string> {
  const { url } = await startService((request, response) => {
    if (request.method === "POST") response.writeHead(201).end("{}");
    else if (status === 0) request.socket.destroy();
    else response.writeHead(status, { location: "/v2" }).end("{}");
  });
  return url;
}

test.each([
  {
    after: "a lost reply",
    status: 0,
    code: "UNAVAILABLE",
    message:
      "The connection to the Podcast service closed before its reply arrived (ECONNRESET). The request was tried 3 times, and may or may not have been carried out",
    strategy: "reconcile",
  },
  {
    after: "a 429",
    status: 429,
    code: "RATE_LIMITED",
    message:
      "The Podcast service is limiting requests and did not carry this one out. The request was tried 3 times",
    strategy: "reconcile",
  },
  {
    after: "a 401",
    status: 401,
    code: "AUTH_REQUIRED",
    message: "The Podcast service wants credentials, and this request had none (status 401)",
    strategy: "reconcile",
  },
])(
  "a later write that ends with $after is partial, and says what was changed and what is uncertain",
  async ({ status, code, message, strategy }) => {
    const { envelope } = await runWrite(await startRefusingTheSecond(status), publish);

    expect(envelope).toMatchObject({
      error: {
        code,
        message: `${CREATED} ${message}`,
        outcome: "partial",
        recovery: { strategy, ...CHECK },
      },
    });
  },
);

test("a later write that ends with a redirect is partial, and asks for a person", async () => {
  const { envelope } = await runWrite(await startRefusingTheSecond(308), publish);

  expect(envelope).toMatchObject({
    error: { code: "UNAVAILABLE", outcome: "partial", recovery: { strategy: "manual", ...CHECK } },
  });
});

test.each([
  { status: 503, outcome: "unknown" },
  { status: 429, outcome: "not_applied" },
])("$status is $outcome when nothing was changed before", async ({ status, outcome }) => {
  const { url } = await startService((_request, response) => {
    response.writeHead(status).end();
  });

  const { envelope } = await runWrite(url, async (service) => {
    const sent = await service.write({ method: "POST", path: ["episodes"], reply: z.json() });
    return sent.ok ? sent.value : httpFail(sent, { partial: undefined });
  });

  expect(envelope).toMatchObject({ error: { outcome } });
});

const PLACED = "Created the Draft episode_new.";

test.each([
  {
    status: 503,
    code: "UNAVAILABLE",
    message: "The Podcast service cannot answer now (status 503)",
    strategy: "reconcile",
  },
  {
    status: 401,
    code: "AUTH_REQUIRED",
    message: "The Podcast service wants credentials, and this request had none (status 401)",
    strategy: "reconcile",
  },
  {
    status: 302,
    code: "UNAVAILABLE",
    message: "The Podcast service answered with a redirect",
    strategy: "manual",
  },
])(
  "a read that ends with $status after the change says that the change was made",
  async ({ status, code, message, strategy }) => {
    const { envelope } = await runWrite(await startRefusingTheSecond(status), async (service) => {
      const created = await service.write({ method: "POST", path: ["episodes"], reply: z.json() });
      if (!created.ok) return httpFail(created, { command: LOOK });
      const found = await service.read({ path: ["episodes", "episode_new"], reply: z.json() });
      return found.ok ? found.value : httpFail(found, { applied: PLACED, command: LOOK });
    });

    expect(envelope).toMatchObject({
      error: {
        code,
        message: expect.stringContaining(`${PLACED} ${message}`) as unknown,
        outcome: "applied",
        recovery: { strategy, ...CHECK },
      },
    });
  },
);

test("a write that fails after the change itself was made leaves the change applied", async () => {
  const { envelope } = await runWrite(await startRefusingTheSecond(429), async (service) => {
    const created = await service.write({ method: "POST", path: ["episodes"], reply: z.json() });
    if (!created.ok) return httpFail(created);
    const told = await service.write({ method: "PUT", path: ["views"], reply: z.json() });
    return told.ok ? told.value : httpFail(told, { applied: PLACED, command: LOOK });
  });

  expect(envelope).toMatchObject({
    error: {
      code: "RATE_LIMITED",
      message: `${PLACED} The Podcast service is limiting requests and did not carry this one out. The request was tried 3 times`,
      outcome: "applied",
      recovery: { strategy: "reconcile", ...CHECK },
    },
  });
});
