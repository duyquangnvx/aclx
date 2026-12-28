import { describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { httpFail } from "../../http.ts";
import { type Handler, NEW_SHOW, writing } from "../../tests/client-cli.ts";
import { holdTheClock, hurryTheClock } from "../../tests/clock.ts";
import type { Interrupt } from "../host/host.ts";
import { ACCESS_TOKEN, type Answer, granted } from "./tests/provider.ts";
import { BUSY, OK, requesting, UNAUTHORIZED } from "./tests/requests.ts";

const SECOND_TOKEN = `${ACCESS_TOKEN}-1`;
const NOT_ACCEPTED =
  "The Podcast service does not accept the credentials of this request (status 401)";
const MAYBE = ", and an earlier try may have been carried out";
const SIGN_IN_AGAIN = {
  strategy: "manual",
  command: "pod-yard self auth login --profile live",
};
const NOT_FOUND: Answer = { status: 404, body: {} };

const SENT_SHOW = '{"title":"Night Trains"}';
const createShow = writing(NEW_SHOW);
const readShows: Handler = async (service) => {
  const found = await service.read({ path: ["shows"], reply: z.json() });
  return found.ok ? found.value : httpFail(found);
};
const replaceShow = writing({ ...NEW_SHOW, method: "PUT" });

describe("a request whose token the service refuses", () => {
  test("is sent once more with a newer one", async () => {
    const { send, provider, tokens } = await requesting(readShows, { refused: [ACCESS_TOKEN] });

    const { envelope } = await send();

    expect(envelope).toMatchObject({ ok: true, data: {} });
    expect(tokens()).toEqual([ACCESS_TOKEN, SECOND_TOKEN]);
    expect(provider.renewals()).toBe(1);
  });

  test("is applied once when it changes something, with its whole body", async () => {
    const { send, tokens, bodies, applied } = await requesting(createShow, {
      refused: [ACCESS_TOKEN],
    });

    const { envelope } = await send();

    expect(envelope).toMatchObject({ ok: true });
    expect(tokens()).toEqual([ACCESS_TOKEN, SECOND_TOKEN]);
    expect(bodies()).toEqual([SENT_SHOW, SENT_SHOW]);
    expect(applied()).toEqual([SENT_SHOW]);
  });

  test("sends the files of a form again", async () => {
    const form = new FormData();
    form.set("cover", new Blob(["pixels"], { type: "image/png" }), "cover.png");
    const { send, bodies, applied } = await requesting(writing({ ...NEW_SHOW, body: form }), {
      refused: [ACCESS_TOKEN],
    });

    await send();

    const [refused] = bodies();
    expect(refused).toContain("pixels");
    expect(applied()).toEqual([refused]);
  });

  test("costs one renewal when many are refused at the same time", async () => {
    const AT_THE_SAME_TIME = 8;
    const { send, provider, tokens, applied } = await requesting(
      async (service) => {
        const all = Array.from({ length: AT_THE_SAME_TIME }, async () => createShow(service));
        return Promise.all(all);
      },
      { refused: [ACCESS_TOKEN] },
    );

    const { envelope } = await send();

    expect(envelope).toMatchObject({ ok: true });
    expect(provider.renewals()).toBe(1);
    expect(tokens()).toHaveLength(2 * AT_THE_SAME_TIME);
    expect(applied()).toHaveLength(AT_THE_SAME_TIME);
  });

  test("gets the token that another process has stored, and nothing is renewed", async () => {
    let isInner = false;
    const outer = await requesting(
      async (service) => {
        if (!isInner) {
          isInner = true;
          await outer.send();
        }
        return createShow(service);
      },
      { refused: [ACCESS_TOKEN], command: { auth: false } },
    );

    const { envelope } = await outer.send();

    expect(envelope).toMatchObject({ ok: true });
    expect(outer.provider.renewals()).toBe(1);
    expect(outer.applied()).toHaveLength(2);
  });

  test("is AUTH_REQUIRED when the newer one is refused too, and nothing more is renewed", async () => {
    const { send, provider, tokens, applied } = await requesting(
      async (service) => {
        await createShow(service);
        return createShow(service);
      },
      { refused: [ACCESS_TOKEN, SECOND_TOKEN] },
    );

    const { envelope } = await send();

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: NOT_ACCEPTED,
        outcome: "not_applied",
        recovery: SIGN_IN_AGAIN,
      },
    });
    expect(provider.renewals()).toBe(1);
    expect(tokens()).toEqual([ACCESS_TOKEN, SECOND_TOKEN, SECOND_TOKEN]);
    expect(applied()).toEqual([]);
  });

  test("says that the newer one was refused as well", async () => {
    const { send } = await requesting(createShow, { refused: [ACCESS_TOKEN, SECOND_TOKEN] });

    const { envelope } = await send();

    expect(envelope).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        message: `${NOT_ACCEPTED}, also with a newer token. The request was tried 2 times`,
        outcome: "not_applied",
        recovery: SIGN_IN_AGAIN,
      },
    });
  });
});

describe("a newer token beside the resends", () => {
  test.each([
    {
      when: "before them",
      answers: [UNAUTHORIZED, BUSY, BUSY, OK],
      sent: [ACCESS_TOKEN, SECOND_TOKEN, SECOND_TOKEN, SECOND_TOKEN],
      ok: true,
    },
    {
      when: "after them",
      answers: [BUSY, BUSY, UNAUTHORIZED, OK],
      sent: [ACCESS_TOKEN, ACCESS_TOKEN, ACCESS_TOKEN, SECOND_TOKEN],
      ok: true,
    },
    {
      when: "between them, of which there are still two at most",
      answers: [BUSY, UNAUTHORIZED, BUSY],
      sent: [ACCESS_TOKEN, ACCESS_TOKEN, SECOND_TOKEN, SECOND_TOKEN],
      ok: false,
    },
  ])("does not count as one, $when", async ({ answers, sent, ok }) => {
    hurryTheClock();
    const { send, tokens } = await requesting(replaceShow, { answers });

    const { envelope } = await send();

    expect(envelope).toMatchObject({ ok });
    expect(tokens()).toEqual(sent);
  });

  test.each([
    {
      ending: "the newer token is refused too",
      answers: ["drop", UNAUTHORIZED],
      error: {
        code: "AUTH_REQUIRED",
        message: `${NOT_ACCEPTED}, also with a newer token. The request was tried 3 times${MAYBE}. Run 'pod-yard self auth login --profile live' and show the user the link that it returns`,
      },
      tries: 3,
    },
    {
      ending: "the item is gone",
      answers: ["drop", UNAUTHORIZED, NOT_FOUND],
      error: {
        code: "UNAVAILABLE",
        message: expect.stringContaining("The request was tried 3 times") as unknown,
      },
      tries: 3,
    },
    {
      ending: "no newer token can be had",
      answers: ["drop", UNAUTHORIZED],
      script: { renewal: () => "drop" },
      error: {
        code: "UNAVAILABLE",
        message: expect.stringMatching(
          /^The connection to the sign-in server at \S+ closed before its reply arrived \(ECONNRESET\)\. The request was tried 2 times, and an earlier try may have been carried out$/v,
        ) as unknown,
      },
      tries: 2,
    },
  ] as const)("leaves a write unknown after a lost reply when $ending", async (row) => {
    hurryTheClock();
    const { answers, error, tries } = row;
    const script = "script" in row ? { script: row.script } : {};
    const { send, tokens } = await requesting(replaceShow, {
      answers,
      ...script,
    });

    const { envelope } = await send();

    expect(envelope).toMatchObject({
      error: { ...error, outcome: "unknown", recovery: { strategy: "reconcile" } },
    });
    expect(tokens()).toHaveLength(tries);
  });
});

describe("the time limit of a request whose token the service refuses", () => {
  const client = { timeoutMs: 2000 };

  test("does not count the renewal", async () => {
    holdTheClock();
    const { send, applied } = await requesting(createShow, {
      refused: [ACCESS_TOKEN],
      client,
      script: {
        renewal: () => {
          vi.advanceTimersByTime(5000);
          return undefined;
        },
      },
    });

    const { envelope } = await send();

    expect(envelope).toMatchObject({ ok: true });
    expect(applied()).toHaveLength(1);
  });

  test("sends nothing more when it leaves less than the try before took, but keeps the token", async () => {
    holdTheClock();
    let isSlow = true;
    const { send, tokens, provider } = await requesting(createShow, {
      client,
      answers: [
        () => {
          if (isSlow) vi.advanceTimersByTime(1100);
          return isSlow ? UNAUTHORIZED : OK;
        },
      ],
    });

    const { envelope } = await send();
    isSlow = false;
    const next = await send();

    expect(envelope).toMatchObject({
      error: {
        code: "UNAVAILABLE",
        message: `${NOT_ACCEPTED}. There is a newer token now, but too little of the 2000 ms was left to send the request again`,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
      },
    });
    expect(next.envelope).toMatchObject({ ok: true });
    expect(tokens()).toEqual([ACCESS_TOKEN, SECOND_TOKEN]);
    expect(provider.renewals()).toBe(1);
  });
});

test("a Run that is stopped during the renewal sends nothing more", async () => {
  const interrupt = Promise.withResolvers<(signal: Interrupt) => void>();
  const { send, provider, tokens } = await requesting(createShow, {
    refused: [ACCESS_TOKEN],
    script: {
      renewal: async () => {
        (await interrupt.promise)("SIGINT");
        return granted({ access_token: SECOND_TOKEN }, 50);
      },
    },
  });

  const { envelope } = await send({ interrupts: interrupt.resolve });
  const next = await send();

  expect(envelope).toMatchObject({
    error: {
      code: "CANCELLED",
      message: `SIGINT interrupted the Run. ${NOT_ACCEPTED}. The Run was stopped before the request was sent again`,
      outcome: "not_applied",
    },
  });
  expect(next.envelope).toMatchObject({ ok: true });
  expect(tokens()).toEqual([ACCESS_TOKEN, SECOND_TOKEN]);
  expect(provider.renewals()).toBe(1);
});

test("a newer token stays out of what --debug prints of an error that holds it", async () => {
  const { send } = await requesting(
    async (service) => {
      const found = await service.read({
        path: ["shows"],
        reply: (body) => {
          throw new Error(`Cannot use ${new TextDecoder().decode(body)}`);
        },
      });
      return found.ok ? z.json().parse(found.value) : httpFail(found);
    },
    {
      refused: [ACCESS_TOKEN],
      answers: [(authorization) => ({ status: 200, body: `${authorization}` })],
    },
  );

  const { envelope, stderr } = await send();

  expect(envelope).toMatchObject({ error: { code: "INTERNAL" } });
  expect(stderr).toContain("Cannot use Bearer ***");
});
