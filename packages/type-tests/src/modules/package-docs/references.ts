import { existsSync } from "node:fs";
import { glob, readFile } from "node:fs/promises";
import { sep } from "node:path";
import { dirname, join, normalize } from "node:path/posix";

import { z } from "zod";

import { type Page, pagesOf } from "./lib/pages.ts";

const LINK = /\]\((?<target>[^)\s]+)\)/gu;
const OUTSIDE = /^(?:https?:|#)/u;
const DECISION = /\bADR \d{4}\b/gu;
const ALWAYS_SHIPPED = "README.md";

const manifestSchema = z.object({ files: z.array(z.string()) });

type Reference = { readonly at: string; readonly target: string };

function matchesIn(name: string, text: string, pattern: RegExp): readonly Reference[] {
  return text.split("\n").flatMap((line, index) =>
    [...line.matchAll(pattern)].map(([whole, target = whole]) => ({
      at: `${name}:${String(index + 1)}`,
      target,
    })),
  );
}

function brokenLinks(page: Page, packageRoot: string, shipped: readonly string[]): string[] {
  return matchesIn(page.name, page.markdown, LINK)
    .filter(({ target }) => !OUTSIDE.test(target))
    .filter(({ target }) => {
      const [path = ""] = target.split("#", 1);
      const file = normalize(join(dirname(page.name), path));
      const ships = shipped.some((entry) => file === entry || file.startsWith(`${entry}/`));
      return !ships || !existsSync(join(packageRoot, file));
    })
    .map(({ at, target }) => `${at}: ${target} leads to no file of the package`);
}

async function missingDecisions(packageRoot: string): Promise<string[]> {
  const problems: string[] = [];
  for await (const name of glob("dist/**/*.d.ts", { cwd: packageRoot })) {
    const text = await readFile(join(packageRoot, name), "utf8");
    for (const { at, target } of matchesIn(name.replaceAll(sep, "/"), text, DECISION)) {
      problems.push(`${at}: ${target} is not in the package`);
    }
  }
  return problems.toSorted();
}

/** What the docs and the declarations of a built package point to and the package does not hold. */
export async function brokenReferences(packageRoot: string): Promise<readonly string[]> {
  const manifest = await readFile(join(packageRoot, "package.json"), "utf8");
  const { files } = manifestSchema.parse(JSON.parse(manifest));
  const shipped = [...files, ALWAYS_SHIPPED];
  const { readme, docs } = await pagesOf(packageRoot);
  return [
    ...[readme, ...docs].flatMap((page) => brokenLinks(page, packageRoot, shipped)),
    ...(await missingDecisions(packageRoot)),
  ];
}
