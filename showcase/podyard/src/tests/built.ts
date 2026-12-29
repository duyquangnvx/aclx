import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

const NOT_BUILT = /(?:^|[\\/])tests[\\/]|\.test\.ts$/u;

async function changedAt(folder: string): Promise<readonly number[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !NOT_BUILT.test(path.slice(folder.length)));
  return Promise.all(files.map(async (path) => (await stat(path)).mtimeMs));
}

/** Throws when a package of this repo has source that is newer than its build. An installed copy has no source and passes. */
export async function expectBuilt(packageRoot: string): Promise<void> {
  const [source, build] = [join(packageRoot, "src"), join(packageRoot, "dist")];
  if (!existsSync(source)) return;
  const builtAt = existsSync(build) ? Math.min(...(await changedAt(build))) : -Infinity;
  if (Math.max(...(await changedAt(source))) > builtAt) {
    throw new Error(
      `Expected ${build} to be newer than ${source}, because this test runs against the build. Run \`pnpm build\` first.`,
    );
  }
}
