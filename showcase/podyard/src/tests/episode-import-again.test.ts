import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { assertFail, assertOk, type TestClient } from "@aclx/core/testing";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { temporaryFolder } from "./episodes.ts";
import { TIMEOUT_ENV } from "./faults.ts";
import { FERRY, FERRY_AUDIO } from "./ferry.ts";
import { ANA, start } from "./start.ts";

const LATE_MS = 3000;
const SLOW_TEST_MS = 20_000;

const listedSchema = z.object({
  data: z.array(z.object({ title: z.string(), createdAt: z.iso.datetime() })),
  meta: z.object({ nextCursor: z.string().nullable() }),
});

async function titlesListed(
  podyard: TestClient,
  argv: readonly string[],
  since: number,
  page: readonly string[] = [],
): Promise<readonly string[]> {
  const { envelope } = await podyard.run([...argv, ...page]);
  const { data, meta } = listedSchema.parse(envelope);
  const titles = data
    .filter(({ createdAt }) => Date.parse(createdAt) >= since)
    .map(({ title }) => title);
  if (meta.nextCursor === null) return titles;
  return [...titles, ...(await titlesListed(podyard, argv, since, ["--cursor", meta.nextCursor]))];
}

async function titlesAfterLooking(
  podyard: TestClient,
  argv: readonly string[],
  {
    title,
    since,
    waits,
  }: { readonly title: string; readonly since: number; readonly waits: boolean },
): Promise<readonly string[]> {
  const listed = await titlesListed(podyard, argv, since);
  if (!waits || listed.includes(title)) return listed;
  return vi.waitFor(
    async () => {
      const later = await titlesListed(podyard, argv, since);
      if (!later.includes(title)) throw new Error("Expected the upload to arrive");
      return later;
    },
    { timeout: LATE_MS, interval: 200 },
  );
}

describe("importing again what the failure says was not created", () => {
  test.each([
    { reply: "a dropped reply", fault: { kind: "drop-reply" }, rest: ["Four", "Five"] },
    {
      reply: "a dropped request",
      fault: { kind: "drop-request" },
      rest: ["Three", "Four", "Five"],
    },
    {
      reply: "a timeout before the write",
      fault: { kind: "hold-reply", holdMs: LATE_MS, apply: "after" },
      rest: ["Four", "Five"],
    },
  ] as const)(
    "creates each of five Episodes once after $reply on the third",
    async ({ fault, rest }) => {
      const older = Array.from({ length: 20 }, (_, index) => ({
        ...FERRY,
        id: `older_${index}`,
        title: "Three",
      }));
      const cwd = await temporaryFolder();
      await writeFile(join(cwd, "ferry.mp3"), FERRY_AUDIO);
      const { service, podyard } = await start({
        accounts: [{ ...ANA, episodes: older }],
        env: TIMEOUT_ENV,
        faults: [{ operation: "createEpisode", call: 3, ...fault }],
      });
      const titles = ["One", "Two", "Three", "Four", "Five"];
      const episodes = titles.map((title) => ({ title, description: "", audio: "ferry.mp3" }));
      const startedAt = Date.now();
      const failed = await podyard.run("episode import", { episodes }, { cwd });
      assertFail(failed, "UNAVAILABLE");
      const { message, recovery } = failed.envelope.error;
      if (recovery.command === undefined) throw new Error("Expected a suggested command");

      const uncertain = /episodes\.(?<index>\d+) \(".*"\) may or may not/u.exec(message);
      const notTried = /Not tried: (?<items>[^ ]+(?:, [^ ]+)*)\. /u.exec(message);
      const [doubtful, ...others] = [
        uncertain?.groups?.["index"] ?? "",
        ...(notTried?.groups?.["items"] ?? "").replaceAll("episodes.", "").split(", "),
      ].flatMap((index) => episodes.slice(Number(index), Number(index) + 1));
      if (doubtful === undefined) throw new Error("Expected an uncertain item");
      const drafts = await titlesAfterLooking(podyard, recovery.argv.slice(1), {
        title: doubtful.title,
        since: message.includes("createdAt tells it from an older one") ? startedAt : 0,
        waits: message.includes("If it is not there, wait and look again"),
      });
      const again = drafts.includes(doubtful.title) ? others : [doubtful, ...others];
      assertOk(await podyard.run("episode import", { episodes: again }, { cwd }));

      expect(again.map(({ title }) => title)).toEqual(rest);
      expect(service.writes().map(({ content }) => content["title"])).toEqual(titles);
      expect(service.duplicates()).toEqual([]);
    },
    SLOW_TEST_MS,
  );

  test("creates each of three Episodes once after an INTERNAL that names none of them", async () => {
    const cwd = await temporaryFolder();
    await writeFile(join(cwd, "ferry.mp3"), FERRY_AUDIO);
    const { service, podyard } = await start({
      faults: [{ operation: "createEpisode", call: 2, kind: "garble-reply" }],
    });
    const titles = ["One", "Two", "Three"];
    const episodes = titles.map((title) => ({ title, description: "", audio: "ferry.mp3" }));
    assertFail(await podyard.run("episode import", { episodes }, { cwd }), "INTERNAL");

    const drafts = await titlesListed(podyard, ["episode", "list", "--status", "draft"], 0);
    const again = episodes.filter(({ title }) => !drafts.includes(title));
    assertOk(await podyard.run("episode import", { episodes: again }, { cwd }));

    expect(again.map(({ title }) => title)).toEqual(["Three"]);
    expect(service.writes().map(({ content }) => content["title"])).toEqual(titles);
  });
});
