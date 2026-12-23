import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { assertFail, assertOk, type TestClient } from "@aclx/core/testing";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import { temporaryFolder } from "./episodes.ts";
import { FERRY, FERRY_AUDIO } from "./ferry.ts";
import { ANA, start } from "./start.ts";

const listedSchema = z.object({
  data: z.array(z.object({ title: z.string() })),
  meta: z.object({ nextCursor: z.string().nullable() }),
});

async function titlesListed(
  podyard: TestClient,
  argv: readonly string[],
  page: readonly string[] = [],
): Promise<readonly string[]> {
  const { envelope } = await podyard.run([...argv, ...page]);
  const { data, meta } = listedSchema.parse(envelope);
  const titles = data.map(({ title }) => title);
  if (meta.nextCursor === null) return titles;
  return [...titles, ...(await titlesListed(podyard, argv, ["--cursor", meta.nextCursor]))];
}

describe("importing again what the failure says was not created", () => {
  test.each(["drop-reply", "drop-request"] as const)(
    "creates each of five Episodes once after %s on the third",
    async (kind) => {
      const older = Array.from({ length: 20 }, (_, index) => ({ ...FERRY, id: `older_${index}` }));
      const cwd = await temporaryFolder();
      await writeFile(join(cwd, "ferry.mp3"), FERRY_AUDIO);
      const { service, podyard } = await start({
        accounts: [{ ...ANA, episodes: older }],
        faults: [{ operation: "createEpisode", call: 3, kind }],
      });
      const titles = ["One", "Two", "Three", "Four", "Five"];
      const episodes = titles.map((title) => ({ title, description: "", audio: "ferry.mp3" }));
      const failed = await podyard.run("episode import", { episodes }, { cwd });
      assertFail(failed, "UNAVAILABLE");
      const { message, recovery } = failed.envelope.error;
      if (recovery.command === undefined) throw new Error("Expected a suggested command");

      const uncertain = /episodes\.(?<index>\d+) \(".*"\) may or may not/u.exec(message);
      const notTried = /Not tried: (?<items>[^ ]+(?:, [^ ]+)*)\. /u.exec(message);
      const drafts = await titlesListed(podyard, recovery.argv.slice(1));
      const again = [
        uncertain?.groups?.["index"] ?? "",
        ...(notTried?.groups?.["items"] ?? "").replaceAll("episodes.", "").split(", "),
      ].flatMap((index) => episodes.slice(Number(index), Number(index) + 1));
      const rest = again.filter(({ title }) => !drafts.includes(title));
      assertOk(await podyard.run("episode import", { episodes: rest }, { cwd }));

      expect(rest.map(({ title }) => title)).toEqual(
        kind === "drop-reply" ? ["Four", "Five"] : ["Three", "Four", "Five"],
      );
      expect(service.writes().map(({ content }) => content["title"])).toEqual(titles);
      expect(service.duplicates()).toEqual([]);
    },
  );
});
