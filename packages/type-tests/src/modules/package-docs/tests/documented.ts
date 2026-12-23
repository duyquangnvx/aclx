import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach } from "vitest";

const made: string[] = [];

afterEach(async () => {
  await Promise.all(made.splice(0).map(async (root) => rm(root, { recursive: true, force: true })));
});

/** A package that ships `dist` and `docs`, with an empty README and one empty page, and with `files` added or put in their place. */
export async function documented(
  files: Readonly<Record<string, string>>,
): Promise<{ readonly packageRoot: string; readonly out: string }> {
  const root = await mkdtemp(join(tmpdir(), "package-docs-"));
  made.push(root);
  const packageRoot = join(root, "package");
  const all = {
    "package.json": JSON.stringify({ files: ["dist", "docs"] }),
    "README.md": "# Package\n",
    "docs/index.md": "# Docs\n",
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(packageRoot, path)), { recursive: true });
    await writeFile(join(packageRoot, path), text);
  }
  return { packageRoot, out: join(root, "out") };
}
