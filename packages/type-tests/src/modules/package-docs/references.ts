import { existsSync } from "node:fs";
import { glob, readFile } from "node:fs/promises";
import { sep } from "node:path";
import { dirname, join, normalize } from "node:path/posix";

import { z } from "zod";

import { proseIn } from "./lib/fences.ts";
import { type Page, pagesOf } from "./lib/pages.ts";

const LINK = /\]\((?<target>[^()<>\s]+)\)/gu;
const UNREAD_LINK = /\][([:]|<(?:a|img)(?:\s|$)/iu;
const OUTSIDE = /^(?:https?:|#)/u;
const DECISION = /\bADR \d{4}\b/gu;
const ALWAYS_SHIPPED = "README.md";

const manifestSchema = z.object({ files: z.array(z.string()) });

function brokenLinks(page: Page, packageRoot: string, shipped: readonly string[]): string[] {
  const isShipped = (target: string): boolean => {
    const [path = ""] = target.split("#", 1);
    const file = normalize(join(dirname(page.name), path));
    const ships = shipped.some((entry) => file === entry || file.startsWith(`${entry}/`));
    return ships && existsSync(join(packageRoot, file));
  };
  return proseIn(page).flatMap(({ at, text }) => {
    const unread = UNREAD_LINK.test(text.replaceAll(LINK, ""))
      ? [`${at}: Expected every link as [text](target), without a title, got '${text}'`]
      : [];
    const broken = [...text.matchAll(LINK)]
      .map(([, target = ""]) => target)
      .filter((target) => !OUTSIDE.test(target) && !isShipped(target))
      .map((target) => `${at}: ${target} leads to no file of the package`);
    return [...unread, ...broken];
  });
}

async function missingDecisions(packageRoot: string): Promise<string[]> {
  const problems: string[] = [];
  for await (const name of glob("dist/**/*.d.ts", { cwd: packageRoot })) {
    const text = await readFile(join(packageRoot, name), "utf8");
    for (const [index, line] of text.split("\n").entries()) {
      for (const [decision] of line.matchAll(DECISION)) {
        const at = `${name.replaceAll(sep, "/")}:${String(index + 1)}`;
        problems.push(`${at}: ${decision} is not in the package`);
      }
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
