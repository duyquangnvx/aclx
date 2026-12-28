import { rm } from "node:fs/promises";

import { assertOk, type TestClient } from "@aclx/core/testing";
import type { PodcastService } from "@aclx/podcast-service";
import { describe, expect, test } from "vitest";

import { ACCOUNTS, jpegCover, recording, request, TIDE_TABLES } from "./episodes.ts";
import {
  HOLD_MS,
  LOST,
  MAYBE,
  WRITER_REFUSED,
  REFUSED,
  SLOW_TEST_MS,
  WRITER_STOPPED,
  TIMEOUT_ENV,
} from "./faults.ts";
import { startStandIn } from "./stand-in.ts";
import { META, start } from "./start.ts";

const RACE_MS = 1500;

const RUN_TIMEOUT = { timeout: "5s" } as const;
const OUT_OF_TIME = {
  code: "DEADLINE_EXCEEDED",
  details: { timeoutMs: 5000 },
};

const PUBLISH_AGAIN = "publish again";
const WAIT_FIRST =
  "wait and look again, since a slow request can still arrive, before you publish again";

const LOOK_AMONG_DRAFTS = {
  strategy: "reconcile",
  command: "podyard episode list --status draft",
  argv: ["podyard", "episode", "list", "--status", "draft"],
};

const lookAt = (id: string | undefined) => ({
  strategy: "reconcile",
  command: `podyard episode get ${id}`,
  argv: ["podyard", "episode", "get", id],
});

const FINISH =
  "Look at the Episode and finish it with episode update, which may be repeated. Do not publish again, which would create another Episode.";

const LATER_STEPS = [
  {
    operation: "setEpisodeCover",
    left: "set the cover, add the Episode to the Show",
    writesBefore: 1,
  },
  { operation: "updateEpisode", left: "add the Episode to the Show", writesBefore: 2 },
] as const;

const NEW_DRAFT = {
  id: "episode_new",
  title: "Night crossing",
  description: "Recorded at sea",
  status: "draft",
  showId: null,
  hasCover: false,
  audioStatus: "processing",
  createdAt: "2026-04-05T06:30:00.000Z",
};

const publishInput = async () => ({
  ...(await recording()),
  cover: await jpegCover(1400, 1400),
  show: "show_tide",
});

describe("episode publish when the check of the Show goes wrong", () => {
  test.each([
    ...LOST.map(({ fault, cause, message }) => ({
      fault,
      code: "UNAVAILABLE",
      message,
      details: { cause },
    })),
    ...REFUSED,
  ])(
    "applies nothing and advises a retry after $fault.kind",
    async ({ fault, ...failure }) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        env: TIMEOUT_ENV,
        faults: [{ operation: "getShow", call: 1, ...fault }],
      });

      const { envelope, exitCode } = await podyard.run("episode publish", await publishInput());

      expect(envelope).toEqual({
        ok: false,
        error: { ...failure, outcome: "not_applied", recovery: { strategy: "retry" } },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toEqual([]);
    },
    SLOW_TEST_MS,
  );

  test("applies nothing when it cannot read the reply", async () => {
    const { service, podyard } = await start({
      accounts: ACCOUNTS,
      faults: [{ operation: "getShow", call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("episode publish", await publishInput());

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in episode publish",
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
    expect(service.writes()).toEqual([]);
  });
});

describe("episode publish when the upload goes wrong", () => {
  test.each(LOST)(
    "is unknown after $fault.kind with $applied write applied, and suggests to list the Drafts",
    async ({ fault, applied, cause, message }) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        env: TIMEOUT_ENV,
        faults: [{ operation: "createEpisode", call: 1, ...fault }],
      });

      const { envelope, exitCode } = await podyard.run("episode publish", await publishInput());

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: `The Draft "Night crossing" may or may not have been created, and no later step was tried. Look for it among the account's Drafts, listed page by page with the newest last; createdAt tells it from an older one. If it is not there, ${cause === "timeout" ? WAIT_FIRST : PUBLISH_AGAIN}. If it is there, finish it with episode update: set the cover, add the Episode to the Show. ${message}${MAYBE}`,
          outcome: "unknown",
          recovery: LOOK_AMONG_DRAFTS,
          details: { cause },
        },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toHaveLength(applied);
    },
    SLOW_TEST_MS,
  );

  test.each(WRITER_REFUSED)(
    "applies nothing and advises a retry after $fault.kind",
    async ({ fault, ...failure }) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        faults: [{ operation: "createEpisode", call: 1, ...fault }],
      });

      const { envelope, exitCode } = await podyard.run("episode publish", await publishInput());

      expect(envelope).toEqual({
        ok: false,
        error: { ...failure, outcome: "not_applied", recovery: { strategy: "retry" } },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toEqual([]);
    },
  );
});

describe.each(LATER_STEPS)(
  "episode publish when $operation goes wrong",
  ({ operation, left, writesBefore }) => {
    const told = (id: string | undefined) =>
      `Created the Draft ${id}. Not known to be done: ${left}. ${FINISH}`;

    test.each(LOST)(
      "is partial after $fault.kind with $applied more write applied, and names the Draft and what is left",
      async ({ fault, applied, cause, message }) => {
        const { service, podyard } = await start({
          accounts: ACCOUNTS,
          env: TIMEOUT_ENV,
          faults: [{ operation, call: 1, ...fault }],
        });

        const { envelope, exitCode } = await podyard.run("episode publish", await publishInput());

        const id = service.writes()[0]?.id;
        expect(envelope).toEqual({
          ok: false,
          error: {
            code: "UNAVAILABLE",
            message: `${told(id)} ${message}${MAYBE}`,
            outcome: "partial",
            recovery: lookAt(id),
            details: { cause },
          },
          meta: META,
        });
        expect(exitCode).toBe(4);
        expect(service.writes()).toHaveLength(writesBefore + applied);
      },
      SLOW_TEST_MS,
    );

    test.each(WRITER_REFUSED)(
      "is partial after $fault.kind",
      async ({ fault, message, ...failure }) => {
        const { service, podyard } = await start({
          accounts: ACCOUNTS,
          faults: [{ operation, call: 1, ...fault }],
        });

        const { envelope, exitCode } = await podyard.run("episode publish", await publishInput());

        const id = service.writes()[0]?.id;
        expect(envelope).toEqual({
          ok: false,
          error: {
            ...failure,
            message: `${told(id)} ${message}`,
            outcome: "partial",
            recovery: lookAt(id),
          },
          meta: META,
        });
        expect(exitCode).toBe(4);
        expect(service.writes()).toHaveLength(writesBefore);
      },
    );
  },
);

describe("episode publish when --timeout runs out", () => {
  test.each([
    { apply: "before", applied: 1 },
    { apply: "after", applied: 0 },
  ] as const)(
    "during the upload, is unknown and suggests to list the Drafts, with $applied write applied",
    async ({ apply, applied }) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        faults: [
          { operation: "createEpisode", call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply },
        ],
      });

      const { envelope, exitCode } = await podyard.run("episode publish", await publishInput(), {
        flags: RUN_TIMEOUT,
      });

      expect(envelope).toEqual({
        ok: false,
        error: {
          ...OUT_OF_TIME,
          message: `The limit of --timeout 5s ran out. The Draft "Night crossing" may or may not have been created, and no later step was tried. Look for it among the account's Drafts, listed page by page with the newest last; createdAt tells it from an older one. If it is not there, ${WAIT_FIRST}. If it is there, finish it with episode update: set the cover, add the Episode to the Show. ${WRITER_STOPPED}${MAYBE}`,
          outcome: "unknown",
          recovery: LOOK_AMONG_DRAFTS,
        },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toHaveLength(applied);
    },
    SLOW_TEST_MS,
  );

  test.each(LATER_STEPS)(
    "during $operation, is partial and names the Draft and what is left",
    async ({ operation, left, writesBefore }) => {
      const { service, podyard } = await start({
        accounts: ACCOUNTS,
        faults: [{ operation, call: 1, kind: "hold-reply", holdMs: HOLD_MS, apply: "after" }],
      });

      const { envelope, exitCode } = await podyard.run("episode publish", await publishInput(), {
        flags: RUN_TIMEOUT,
      });

      const id = service.writes()[0]?.id;
      expect(envelope).toEqual({
        ok: false,
        error: {
          ...OUT_OF_TIME,
          message: `The limit of --timeout 5s ran out. Created the Draft ${id}. Not known to be done: ${left}. ${FINISH} ${WRITER_STOPPED}${MAYBE}`,
          outcome: "partial",
          recovery: lookAt(id),
        },
        meta: META,
      });
      expect(exitCode).toBe(4);
      expect(service.writes()).toHaveLength(writesBefore);
    },
    SLOW_TEST_MS,
  );
});

test.each([
  { operation: "createEpisode", applied: 1 },
  { operation: "setEpisodeCover", applied: 2 },
  { operation: "updateEpisode", applied: 3 },
] as const)(
  "episode publish fails as INTERNAL and unknown when it cannot read the reply to $operation",
  async ({ operation, applied }) => {
    const { service, podyard } = await start({
      accounts: ACCOUNTS,
      faults: [{ operation, call: 1, kind: "garble-reply" }],
    });

    const { envelope, exitCode } = await podyard.run("episode publish", await publishInput());

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "INTERNAL",
        message: "Unexpected error in episode publish",
        outcome: "unknown",
        recovery: { strategy: "reconcile" },
      },
      meta: META,
    });
    expect(exitCode).toBe(5);
    expect(service.writes()).toHaveLength(applied);
  },
);

async function publishWhile(
  operation: "createEpisode" | "setEpisodeCover",
  input: Awaited<ReturnType<typeof publishInput>>,
  change: (service: PodcastService, id: string) => Promise<void>,
): Promise<{
  readonly podyard: TestClient;
  readonly envelope: unknown;
  readonly exitCode: number;
  readonly id: string | undefined;
}> {
  const { service, podyard } = await start({
    accounts: ACCOUNTS,
    faults: [{ operation, call: 1, kind: "hold-reply", holdMs: RACE_MS, apply: "before" }],
  });
  const running = podyard.run("episode publish", input);
  await expect.poll(() => service.writes().map((write) => write.operation)).toContain(operation);
  const id = service.writes()[0]?.id;
  await change(service, id ?? "");
  const { envelope, exitCode } = await running;
  return { podyard, envelope, exitCode, id };
}

test("episode publish fails as not applied when the service refuses the connection", async () => {
  const { service, podyard } = await start({ accounts: ACCOUNTS });
  await service.stop();

  const { envelope, exitCode } = await podyard.run("episode publish", await publishInput());

  expect(envelope).toEqual({
    ok: false,
    error: {
      code: "UNAVAILABLE",
      message: `Cannot connect to the Podcast service at ${service.url} (ECONNREFUSED at ${new URL(service.url).host})`,
      outcome: "not_applied",
      recovery: { strategy: "retry" },
      details: { cause: "network" },
    },
    meta: META,
  });
  expect(exitCode).toBe(4);
});

describe("episode publish when something else changes while it runs", () => {
  test("is partial and names the Draft when the service stops accepting the token after the upload", async () => {
    const url = await startStandIn((message, response) => {
      message.resume().on("end", () => {
        const statuses: Readonly<Record<string, number>> = { GET: 200, POST: 201 };
        response.writeHead(statuses[message.method ?? ""] ?? 401);
        response.end(JSON.stringify(message.method === "GET" ? TIDE_TABLES : NEW_DRAFT));
      });
    });
    const { podyard } = await start({ env: { PODYARD_URL: url } });

    const { envelope, exitCode } = await podyard.run("episode publish", await publishInput());

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "AUTH_REQUIRED",
        message: `Created the Draft episode_new. Not known to be done: set the cover, add the Episode to the Show. ${FINISH} The Podcast service does not accept the account's token`,
        outcome: "partial",
        recovery: lookAt("episode_new"),
      },
      meta: META,
    });
    expect(exitCode).toBe(3);
  });

  test("publishes with a cover whose file is gone after the upload", async () => {
    const input = await publishInput();

    const { envelope } = await publishWhile("createEpisode", input, async () => rm(input.cover));

    expect(envelope).toMatchObject({ ok: true, data: { status: "published", hasCover: true } });
  });

  test.each([
    { step: "the cover is set", heldAfter: "createEpisode" },
    { step: "it is in the Show", heldAfter: "setEpisodeCover" },
  ] as const)(
    "is a partial not found when the Draft is deleted before $step, and publishing again is right",
    async ({ heldAfter }) => {
      const input = await publishInput();

      const { podyard, envelope, exitCode, id } = await publishWhile(
        heldAfter,
        input,
        async (held, draft) => request(held, "DELETE", `/episodes/${draft}`),
      );
      const again = await podyard.run("episode publish", input);

      expect(envelope).toEqual({
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: `Created the Draft ${id}, but it is gone now, and publishing again creates no second Episode. The Episode ${id} is deleted.`,
          outcome: "partial",
          recovery: { strategy: "reconcile" },
        },
        meta: META,
      });
      expect(exitCode).toBe(1);
      assertOk(again);
      const episodes = await podyard.run(["episode", "list", "--show", "show_tide", "--all"]);
      expect(episodes.envelope).toMatchObject({
        ok: true,
        data: [{ id: "episode_ferry" }, { id: again.envelope.data.id, title: "Night crossing" }],
      });
      const drafts = await podyard.run(["episode", "list", "--status", "draft", "--all"]);
      expect(drafts.envelope).toMatchObject({ ok: true, data: [{ id: "episode_draft" }] });
    },
  );

  test("is a partial conflict when the Draft was added to another Show", async () => {
    const { envelope, exitCode, id } = await publishWhile(
      "setEpisodeCover",
      await publishInput(),
      async (service, draft) =>
        request(service, "PATCH", `/episodes/${draft}`, { showId: "show_night" }),
    );

    expect(envelope).toEqual({
      ok: false,
      error: {
        code: "CONFLICT",
        message: `Created the Draft ${id}. Not known to be done: add the Episode to the Show. The Episode ${id} is already in the Show show_night. An Episode cannot move to another Show`,
        outcome: "partial",
        recovery: lookAt(id),
      },
      meta: META,
    });
    expect(exitCode).toBe(1);
  });
});
