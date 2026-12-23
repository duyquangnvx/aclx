import { exec } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { runBinary } from "./binary.ts";
import { TIDE_TABLES } from "./episodes.ts";
import { ANA, PACKAGE_ROOT, start, TOKEN } from "./start.ts";

const INSTALL_TIMEOUT_MS = 120_000;

const run = promisify(exec);

function folderOf(dependency: string, dependent: string): string {
  const { resolve } = createRequire(join(dependent, "package.json"));
  return dirname(resolve(`${dependency}/package.json`));
}

const CORE = folderOf("@aclx/core", PACKAGE_ROOT);

async function pack(packageRoot: string, into: string): Promise<string> {
  await mkdir(into);
  await run(`pnpm pack --pack-destination "${into}"`, { cwd: packageRoot });
  const [tarball] = await readdir(into);
  if (tarball === undefined) throw new Error(`Expected a tarball in ${into}`);
  return join(into, tarball);
}

let folder: string;
let installed: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "podyard-package-"));
  const project = join(folder, "project");
  await mkdir(project);
  await writeFile(join(project, "package.json"), "{}");
  const sources = [
    await pack(PACKAGE_ROOT, join(folder, "podyard")),
    await pack(CORE, join(folder, "core")),
    folderOf("zod", PACKAGE_ROOT),
    folderOf("yaml", CORE),
  ];
  const quoted = sources.map((source) => `"${source}"`).join(" ");
  await run(`npm install --offline --install-links --no-audit --no-fund ${quoted}`, {
    cwd: project,
  });
  installed = join(project, "node_modules", "podyard");
}, INSTALL_TIMEOUT_MS);

afterAll(() => rm(folder, { recursive: true }));

describe("the packed CLI", () => {
  test("holds the program and what an agent reads, and nothing else", async () => {
    expect((await readdir(installed)).toSorted()).toEqual([
      "CHANGELOG.md",
      "dist",
      "docs",
      "package.json",
      "skills",
    ]);
  });

  test("names the server it is developed against, or what it is developed for, in no file", async () => {
    const entries = await readdir(installed, { recursive: true, withFileTypes: true });
    const paths = entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
    const telling = /@aclx\/podcast-service|showcase|evaluat|scenario|\bfaults?\b|\btests\b/iu;
    const found = await Promise.all(
      paths.map(async (path) => {
        const name = relative(installed, path);
        return telling.test(`${name}\n${await readFile(path, "utf8")}`) ? [name] : [];
      }),
    );

    expect(paths).not.toEqual([]);
    expect(found.flat()).toEqual([]);
  });
});

describe("the packed CLI in an empty project", () => {
  test("answers a read from a running service", async () => {
    const { service } = await start({ accounts: [{ ...ANA, shows: [TIDE_TABLES] }] });

    const { stdout, exitCode } = await runBinary(installed, ["show", "get", "Tide Tables"], {
      PODYARD_URL: service.url,
      PODYARD_TOKEN: TOKEN,
    });

    expect(JSON.parse(stdout)).toMatchObject({ ok: true, data: TIDE_TABLES });
    expect(exitCode).toBe(0);
  });

  test("reports a failure of a running service", async () => {
    const { service } = await start();

    const { stderr, exitCode } = await runBinary(installed, ["episode", "get", "episode_none"], {
      PODYARD_URL: service.url,
      PODYARD_TOKEN: TOKEN,
    });

    expect(JSON.parse(stderr)).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND", message: "No Episode has the ID episode_none." },
    });
    expect(exitCode).toBe(1);
  });

  test("names its docs, its changelog and its environment variables with --context", async () => {
    const { stdout, exitCode } = await runBinary(installed, ["--context"], {});

    expect(JSON.parse(stdout)).toMatchObject({
      ok: true,
      data: {
        name: "podyard",
        docs: expect.stringMatching(/podyard.docs$/u) as unknown,
        changelog: expect.stringMatching(/podyard.CHANGELOG\.md$/u) as unknown,
        app: {
          environment: {
            PODYARD_URL: expect.any(String) as unknown,
            PODYARD_TOKEN: expect.any(String) as unknown,
            PODYARD_TIMEOUT_MS: expect.any(String) as unknown,
          },
        },
      },
      meta: { warnings: [] },
    });
    expect(exitCode).toBe(0);
    expect(await readdir(join(installed, "docs"))).toEqual(["publishing.md"]);
  });

  test("installs its skill for every harness, with the line that shows the context", async () => {
    const home = join(folder, "home");
    await mkdir(home);

    const { stdout, exitCode } = await runBinary(installed, ["self", "skills", "install"], {
      HOME: home,
      USERPROFILE: home,
    });

    const copies = [
      join(home, ".agents", "skills", "podyard"),
      join(home, ".claude", "skills", "podyard"),
    ];
    expect(JSON.parse(stdout)).toMatchObject({
      ok: true,
      data: { changes: copies.map((dir) => ({ skill: "podyard", dir, change: "create" })) },
    });
    expect(exitCode).toBe(0);
    for (const copy of copies) {
      const text = await readFile(join(copy, "SKILL.md"), "utf8");
      expect(text).toContain("name: podyard");
      expect(text).toContain("!`podyard --context");
    }
  });
});
