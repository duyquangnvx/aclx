import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vitest";

import { PACKAGE_ROOT } from "./start.ts";

const OTHER_WORDS: Readonly<Record<string, RegExp>> = {
  Show: /\bchannels?\b/iu,
  Episode: /\btracks?\b/iu,
  Draft: /\borphans?\b/iu,
  Announcement: /\b(?:broadcasts?|notifications?)\b/iu,
  "Listener password": /\b(?:show passwords?|access codes?)\b/iu,
  "Podcast service": /\b(?:podcast hosts?|backends?)\b/iu,
};
const SERVICE_DOCS = join(PACKAGE_ROOT, "..", "podcast-service", "docs");

async function textsIn(folder: string): Promise<readonly string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && !entry.parentPath.includes("tests"))
    .map((entry) => join(entry.parentPath, entry.name));
}

test("each term of the podcast domain has one word in the CLI, its docs and those of its server", async () => {
  const folders = [
    ...["src", "docs", "skills"].map((name) => join(PACKAGE_ROOT, name)),
    SERVICE_DOCS,
  ];
  const paths = (await Promise.all(folders.map(textsIn))).flat();
  const found = await Promise.all(
    paths.map(async (path) => {
      const lines = (await readFile(path, "utf8")).split("\n");
      return lines.flatMap((line, index) =>
        Object.entries(OTHER_WORDS)
          .filter(([, other]) => other.test(line))
          .map(([term]) => `${path}:${String(index + 1)}: call it ${term}: ${line.trim()}`),
      );
    }),
  );

  expect(found.flat()).toEqual([]);
});
