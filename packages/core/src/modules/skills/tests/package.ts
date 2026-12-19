import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach } from "vitest";

const made: string[] = [];

afterEach(async () => {
  await Promise.all(made.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })));
});

export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "aclx-skills-"));
  made.push(dir);
  return dir;
}

export type Files = Readonly<Record<string, string>>;

export async function writeFiles(root: string, files: Files): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
  }
}

/** A package root holding `package.json` at `version` and the given files. */
export async function packageWith(files: Files, version = "1.0.0"): Promise<string> {
  const root = await tempDir();
  await writeFiles(root, { "package.json": JSON.stringify({ version }), ...files });
  return root;
}

export function skillMd(name: string, body = "Use the CLI.\n", frontmatter = ""): string {
  return `---\nname: ${name}\ndescription: A skill\n${frontmatter}---\n${body}`;
}
