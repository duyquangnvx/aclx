import type { PodcastService, PodcastServiceOptions } from "@aclx/podcast-service";
import { assertFail, assertOk, type TestClient } from "@aclx/core/testing";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import { jpegCover, recording, TIDE_TABLES } from "./episodes.ts";
import { everyTry, HOLD_MS, TIMEOUT_ENV } from "./faults.ts";
import { FERRY } from "./ferry.ts";
import { LATE_MS, lookAgain } from "./look-again.ts";
import { ANA, start, TOKEN } from "./start.ts";

const SLOW_TEST_MS = 20_000;

const OLDER_THAN_A_PAGE = 21;

const YES = { flags: { yes: true } };

const LOST = [
  { reply: "dropped replies", env: {}, fault: { kind: "drop-reply" } },
  { reply: "dropped requests", env: {}, fault: { kind: "drop-request" } },
  {
    reply: "a timeout after the write",
    env: TIMEOUT_ENV,
    fault: { kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
  },
  {
    reply: "a timeout before the write",
    env: TIMEOUT_ENV,
    fault: { kind: "hold-reply", holdMs: LATE_MS, apply: "after" },
  },
] as const;

const draftsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      hasCover: z.boolean(),
      createdAt: z.iso.datetime(),
    }),
  ),
  meta: z.object({ nextCursor: z.string().nullable() }),
});

type Draft = z.infer<typeof draftsSchema>["data"][number];

const episodeSchema = z.object({
  data: z.object({ id: z.string(), hasCover: z.boolean() }),
});

const ANA_WITH_OLDER_DRAFTS_OF_THE_SAME_TITLE = {
  ...ANA,
  shows: [TIDE_TABLES],
  episodes: Array.from({ length: OLDER_THAN_A_PAGE }, (_, index) => ({
    ...FERRY,
    id: `older_${index}`,
    title: "Night crossing",
  })),
};

type Input = Awaited<ReturnType<typeof recording>> & {
  readonly cover: string;
  readonly show: string;
};

type Interrupted = {
  readonly service: PodcastService;
  readonly podyard: TestClient;
  readonly input: Input;
  readonly startedAt: number;
  readonly message: string;
  readonly suggested: readonly string[];
};

async function interruptedPublish(
  faults: PodcastServiceOptions["faults"],
  env: Readonly<Record<string, string>> = {},
): Promise<Interrupted> {
  const { service, podyard } = await start({
    accounts: [ANA_WITH_OLDER_DRAFTS_OF_THE_SAME_TITLE],
    env,
    faults,
  });
  const input = {
    ...(await recording()),
    cover: await jpegCover(1400, 1400),
    show: "show_tide",
  };
  const startedAt = Date.now();
  const failed = await podyard.run("episode publish", input);
  assertFail(failed, "UNAVAILABLE");
  const { message, recovery } = failed.envelope.error;
  if (recovery.command === undefined) throw new Error("Expected a suggested command");
  return { service, podyard, input, startedAt, message, suggested: recovery.argv.slice(1) };
}

async function draftsListed(
  podyard: TestClient,
  argv: readonly string[],
  page: readonly string[] = [],
): Promise<readonly Draft[]> {
  const { envelope } = await podyard.run([...argv, ...page]);
  const { data, meta } = draftsSchema.parse(envelope);
  if (meta.nextCursor === null) return data;
  return [...data, ...(await draftsListed(podyard, argv, ["--cursor", meta.nextCursor]))];
}

async function uploadedDraft({
  podyard,
  input,
  startedAt,
  suggested,
}: Interrupted): Promise<Draft | undefined> {
  const drafts = await draftsListed(podyard, suggested);
  return drafts.find(
    ({ title, createdAt }) => title === input.title && Date.parse(createdAt) >= startedAt,
  );
}

async function draftAfterLooking(publish: Interrupted): Promise<Draft | undefined> {
  expect(publish.message).toContain("If it is not there, wait and look again");
  return lookAgain(async () => uploadedDraft(publish));
}

async function expectPublishedOnce(service: PodcastService, id: string): Promise<void> {
  const response = await fetch(`${service.url}/episodes?showId=show_tide`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  expect(await response.json()).toMatchObject({
    items: [{ id, title: "Night crossing", status: "published", hasCover: true }],
    nextCursor: null,
  });
  const uploads = service.writes().filter(({ operation }) => operation === "createEpisode");
  expect(uploads).toHaveLength(1);
  expect(service.duplicates()).toEqual([]);
}

describe("finishing an episode publish whose upload got no reply", () => {
  test.each(LOST.filter(({ fault }) => fault.kind !== "drop-request"))(
    "after $reply, the Draft in the suggested list is finished with episode update",
    async ({ fault, env }) => {
      const publish = await interruptedPublish(
        [{ operation: "createEpisode", call: 1, ...fault }],
        env,
      );
      const { service, podyard, input, message } = publish;

      const draft = await draftAfterLooking(publish);
      if (draft === undefined) throw new Error("Expected the upload to arrive");
      const { id } = draft;
      expect(message).toContain("finish it with episode update: set the cover, add the Episode");
      const finished = await podyard.run(
        "episode update",
        {
          episode: id,
          cover: input.cover,
          show: input.show,
        },
        YES,
      );

      assertOk(finished);
      await expectPublishedOnce(service, id);
    },
    SLOW_TEST_MS,
  );

  test("after a dropped request, no new Draft is listed and episode publish is right to repeat", async () => {
    const publish = await interruptedPublish([
      { operation: "createEpisode", call: 1, kind: "drop-request" },
    ]);
    const { service, podyard, input, message } = publish;

    expect(await draftAfterLooking(publish)).toBeUndefined();
    expect(message).toContain("before you publish again.");
    const again = await podyard.run("episode publish", input);

    assertOk(again);
    await expectPublishedOnce(service, again.envelope.data.id);
  });

  test("publishing again without looking creates a duplicate", async () => {
    const { service, podyard, input } = await interruptedPublish([
      { operation: "createEpisode", call: 1, kind: "drop-reply" },
    ]);

    assertOk(await podyard.run("episode publish", input));

    const uploads = service.writes().filter(({ operation }) => operation === "createEpisode");
    expect(uploads).toHaveLength(2);
    expect(service.duplicates()).toEqual([uploads[1]]);
  });
});

describe.each([
  { step: "setting the cover", operation: "setEpisodeCover" },
  { step: "adding it to the Show", operation: "updateEpisode" },
] as const)("finishing an episode publish when $step got no reply", ({ operation }) => {
  test.each(LOST)(
    "after $reply, episode get shows what is missing and episode update does it",
    async ({ fault, env }) => {
      const { service, podyard, input, message, suggested } = await interruptedPublish(
        everyTry({ operation, call: 1, ...fault }),
        env,
      );

      const looked = await podyard.run(suggested);
      const { id, hasCover } = episodeSchema.parse(looked.envelope).data;
      expect(message).toContain(`Created the Draft ${id}.`);
      expect(message).toContain("finish it with episode update, which may be repeated");
      const finished = await podyard.run(
        "episode update",
        {
          episode: id,
          ...(hasCover ? {} : { cover: input.cover }),
          show: input.show,
        },
        YES,
      );

      assertOk(finished);
      await expectPublishedOnce(service, id);
    },
    SLOW_TEST_MS,
  );
});

describe("finishing an episode publish that failed as INTERNAL", () => {
  const FIELDS = ["--all", "--fields", "id,title,hasCover,createdAt"];

  async function brokenPublish(operation: "createEpisode" | "setEpisodeCover" | "updateEpisode") {
    const { service, podyard } = await start({
      accounts: [ANA_WITH_OLDER_DRAFTS_OF_THE_SAME_TITLE],
      faults: [{ operation, call: 1, kind: "garble-reply" }],
    });
    const input = {
      ...(await recording()),
      cover: await jpegCover(1400, 1400),
      show: "show_tide",
    };
    const startedAt = Date.now();
    assertFail(await podyard.run("episode publish", input), "INTERNAL");
    const found = async (filter: readonly string[]) => {
      const { envelope } = await podyard.run(["episode", "list", ...filter, ...FIELDS]);
      const { data } = draftsSchema.parse(envelope);
      return data.filter(
        ({ title, createdAt }) => title === input.title && Date.parse(createdAt) >= startedAt,
      );
    };
    return { service, podyard, input, found };
  }

  test.each([
    { operation: "createEpisode", hasCover: false },
    { operation: "setEpisodeCover", hasCover: true },
  ] as const)(
    "after $operation, the Episode is among the Drafts and episode update finishes it",
    async ({ operation, hasCover }) => {
      const { service, podyard, input, found } = await brokenPublish(operation);

      const [draft] = await found(["--status", "draft"]);
      expect(draft).toMatchObject({ hasCover });
      const id = draft?.id ?? "";
      const finished = await podyard.run(
        "episode update",
        {
          episode: id,
          ...(hasCover ? {} : { cover: input.cover }),
          show: input.show,
        },
        YES,
      );

      assertOk(finished);
      await expectPublishedOnce(service, id);
    },
  );

  test("after the last step, the Episode is in the Show and nothing is left to do", async () => {
    const { service, found } = await brokenPublish("updateEpisode");

    expect(await found(["--status", "draft"])).toEqual([]);
    const [published] = await found(["--show", "show_tide"]);

    await expectPublishedOnce(service, published?.id ?? "");
  });
});
