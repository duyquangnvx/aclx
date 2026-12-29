import { exec } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { z } from "zod";

import { runBinary } from "./binary.ts";
import { TIDE_TABLES } from "./episodes.ts";
import { ANA, PACKAGE_ROOT, start, TOKEN } from "./start.ts";

const INSTALL_TIMEOUT_MS = 120_000;

const packedSchema = z.object({
  filename: z.string(),
  files: z.array(z.object({ path: z.string() })).nonempty(),
});

async function pnpm(command: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    exec(`pnpm ${command}`, { cwd }, (error, stdout, stderr) => {
      if (error === null) resolve(stdout);
      else reject(new Error(`pnpm ${command} failed in ${cwd}\n${stdout}${stderr}`));
    });
  });
}

function folderOf(dependency: string, dependent: string): string {
  const { resolve } = createRequire(join(dependent, "package.json"));
  return dirname(resolve(`${dependency}/package.json`));
}

const CORE = folderOf("@aclx/core", PACKAGE_ROOT);

async function pack(
  packageRoot: string,
  into: string,
): Promise<{ readonly source: string; readonly files: readonly string[] }> {
  const packed = await pnpm(`pack --json --pack-destination "${into}"`, packageRoot);
  const { filename, files } = packedSchema.parse(JSON.parse(packed));
  return { source: `file:../${basename(filename)}`, files: files.map(({ path }) => path) };
}

async function copyPackage(packageRoot: string, into: string): Promise<string> {
  const name = basename(packageRoot);
  await cp(packageRoot, join(into, name), { recursive: true });
  return `file:../${name}`;
}

let folder: string;
let installed: string;
let packedFiles: readonly string[];

beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), "podyard-package-")));
  const project = join(folder, "project");
  await mkdir(project);
  const podyard = await pack(PACKAGE_ROOT, folder);
  const core = await pack(CORE, folder);
  const manifest = { dependencies: { podyard: podyard.source } };
  const settingsWithoutNetwork = {
    overrides: {
      "@aclx/core": core.source,
      zod: await copyPackage(folderOf("zod", PACKAGE_ROOT), folder),
      yaml: await copyPackage(folderOf("yaml", CORE), folder),
    },
  };
  await writeFile(join(project, "package.json"), JSON.stringify(manifest));
  await writeFile(join(project, "pnpm-workspace.yaml"), JSON.stringify(settingsWithoutNetwork));
  await pnpm("install --offline --no-frozen-lockfile", project);
  installed = join(project, "node_modules", "podyard");
  packedFiles = podyard.files;
  const { exitCode, stderr } = await runBinary(installed, ["--version"], {});
  if (exitCode !== 0) throw new Error(`Expected the installed CLI to start, got\n${stderr}`);
}, INSTALL_TIMEOUT_MS);

afterAll(() => rm(folder, { recursive: true }));

describe("the packed CLI", () => {
  test("holds the program and what an agent reads, and nothing else", () => {
    const atTheTop = new Set(packedFiles.map((path) => path.replace(/[\\/].*$/u, "")));

    expect([...atTheTop].toSorted()).toEqual([
      "CHANGELOG.md",
      "dist",
      "docs",
      "package.json",
      "skills",
    ]);
  });

  test("names the server it is developed against, or what it is developed for, in no file", async () => {
    const telling = /@aclx\/podcast-service|showcase|evaluat|scenario|\bfaults?\b|\btests\b/iu;
    const found = await Promise.all(
      packedFiles.map(async (path) => {
        const text = await readFile(join(installed, path), "utf8");
        return telling.test(`${path}\n${text}`) ? [path] : [];
      }),
    );

    expect(found.flat()).toEqual([]);
  });
});

describe("the packed CLI in an empty project", () => {
  test("answers a read from a running service", async () => {
    const { service } = await start({ accounts: [{ ...ANA, shows: [TIDE_TABLES] }] });

    const { stdout, stderr, exitCode } = await runBinary(
      installed,
      ["show", "get", "Tide Tables"],
      {
        PODYARD_URL: service.url,
        PODYARD_TOKEN: TOKEN,
      },
    );

    expect(stderr).toBe("");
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
    const { stdout, stderr, exitCode } = await runBinary(installed, ["--context"], {});

    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toMatchObject({
      ok: true,
      data: {
        name: "podyard",
        docs: expect.stringMatching(/podyard.docs$/u) as unknown,
        changelog: expect.stringMatching(/podyard.CHANGELOG\.md$/u) as unknown,
        environment: {
          PODYARD_URL: { required: true },
          PODYARD_TIMEOUT_MS: { required: false },
          PODYARD_PROFILE: { required: false },
          PODYARD_TOKEN: { required: false },
        },
      },
      meta: { warnings: [] },
    });
    expect(exitCode).toBe(0);
    expect(await readdir(join(installed, "docs"))).toEqual([
      "profiles.md",
      "protecting.md",
      "publishing.md",
      "signing-in.md",
    ]);
  });

  test("installs its skill for every harness, with the line that shows the context", async () => {
    const home = join(folder, "home");
    await mkdir(home);

    const { stdout, stderr, exitCode } = await runBinary(installed, ["self", "skills", "install"], {
      HOME: home,
      USERPROFILE: home,
    });

    const copies = [
      join(home, ".agents", "skills", "podyard"),
      join(home, ".claude", "skills", "podyard"),
    ];
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toMatchObject({
      ok: true,
      data: { changes: copies.map((dir) => ({ skill: "podyard", dir, change: "create" })) },
    });
    expect(exitCode).toBe(0);
    for (const copy of copies) {
      const text = await readFile(join(copy, "SKILL.md"), "utf8");
      expect(text).toContain("name: podyard");
      expect(text).toContain(
        "!`podyard --context 2>/dev/null || echo 'podyard is not on PATH: install it'`\n",
      );
    }
  });
});
