import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

import { fencesIn } from "./lib/fences.ts";
import { type Page, pagesOf } from "./lib/pages.ts";

const PATH_LINE = /^\/\/ (?<path>src\/[\w./-]+\.ts)$/u;

interface Sample {
  readonly at: string;
  readonly path: string;
  readonly code: string;
}

function samplesIn(page: Page): readonly Sample[] {
  return fencesIn(page)
    .filter(({ language }) => language === "ts")
    .map(({ at, lines }) => {
      const path = PATH_LINE.exec(lines[0] ?? "")?.groups?.["path"];
      if (path === undefined) {
        throw new Error(
          `${at}: Expected the sample to start with the file it goes in, such as // src/cli.ts`,
        );
      }
      return { at, path, code: `${lines.join("\n")}\n` };
    });
}

async function writeProgram(
  pages: readonly Page[],
  out: string,
  baseConfig: string,
): Promise<void> {
  const config = {
    extends: relative(out, baseConfig),
    compilerOptions: { noEmit: true },
    include: ["src"],
  };
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "tsconfig.json"), JSON.stringify(config));
  const written = new Map<string, string>();
  for (const { at, path, code } of pages.flatMap(samplesIn)) {
    const other = written.get(path);
    if (other !== undefined) {
      throw new Error(`${at}: Expected one sample for ${path}, and ${other} has another`);
    }
    written.set(path, at);
    await mkdir(dirname(join(out, path)), { recursive: true });
    await writeFile(join(out, path), code);
  }
}

/**
 * Writes the TypeScript samples of a package's README and those of its `docs/` as two programs in `out`, which it
 * empties first. Each gets a `tsconfig.json` that extends `baseConfig`.
 */
export async function writeDocSamples(
  packageRoot: string,
  out: string,
  baseConfig: string,
): Promise<void> {
  const { readme, docs } = await pagesOf(packageRoot);
  await rm(out, { recursive: true, force: true });
  await writeProgram([readme], join(out, "readme"), baseConfig);
  await writeProgram(docs, join(out, "docs"), baseConfig);
}
