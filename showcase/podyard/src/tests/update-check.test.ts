import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { platform, tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, onTestFinished, test } from "vitest";
import { z } from "zod";

import { runBinary } from "./binary.ts";
import { CORE, folderOf } from "./folders.ts";
import { packed, type Registry, startRegistry } from "./registry.ts";
import { inShell, shellEnvironment } from "./shell.ts";
import { PACKAGE_ROOT } from "./start.ts";

const REAL_NPM = { timeout: 180_000 };
const CURRENT = "1.4.0";
const NEWER = "1.5.0";
const ON_WINDOWS = platform() === "win32";

const manifestSchema = z.looseObject({
  version: z.string(),
  files: z.array(z.string()).optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
});
const answerSchema = z.object({ data: z.object({ commands: z.array(z.string()) }) });

async function manifestIn(folder: string) {
  return manifestSchema.parse(JSON.parse(await readFile(join(folder, "package.json"), "utf8")));
}

let folder = "";
let home = "";
let withoutNewer: Registry;
let withNewer: Registry;

async function asPublished(version: string): Promise<string> {
  const { private: _, files = [], ...manifest } = await manifestIn(PACKAGE_ROOT);
  const { version: core } = await manifestIn(CORE);
  const copy = join(folder, `podyard-${version}`);
  await Promise.all(
    files.map(async (path) => cp(join(PACKAGE_ROOT, path), join(copy, path), { recursive: true })),
  );
  const dependencies = { ...manifest.dependencies, "@aclx/core": core };
  await writeFile(
    join(copy, "package.json"),
    JSON.stringify({ ...manifest, version, files, dependencies }),
  );
  return copy;
}

type Machine = {
  readonly prefix: string;
  readonly env: Readonly<Record<string, string>>;
  readonly globalCopy: string;
};

async function ownMachine(registry: string): Promise<Machine> {
  const prefix = join(await mkdtemp(join(folder, "machine-")), "global packages");
  const nodeModules = join(prefix, ...(ON_WINDOWS ? [] : ["lib"]), "node_modules");
  await mkdir(nodeModules, { recursive: true });
  const bin = ON_WINDOWS ? prefix : join(prefix, "bin");
  const env = shellEnvironment(bin, {
    HOME: home,
    USERPROFILE: home,
    npm_config_cache: join(folder, "npm-cache"),
    npm_config_prefix: prefix,
    npm_config_registry: registry,
    npm_config_userconfig: join(home, ".npmrc"),
  });
  return { prefix, env, globalCopy: join(nodeModules, "podyard") };
}

async function withCurrentInstalled(registry: string): Promise<Machine> {
  const made = await ownMachine(registry);
  await inShell(`npm install -g podyard@${CURRENT}`, home, made.env);
  return made;
}

async function updateCheck(copy: string, env: Machine["env"]) {
  const { stdout, stderr, exitCode } = await runBinary(copy, ["self", "update-check"], env);
  return { answer: JSON.parse(`${stdout}${stderr}`) as unknown, exitCode };
}

beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), "podyard-update-")));
  home = join(folder, "home");
  await mkdir(home);
  const { env } = await ownMachine("http://127.0.0.1:1/");
  const pack = async (source: string) => packed(source, folder, env);
  const dependencies = await Promise.all(
    [CORE, folderOf("zod", PACKAGE_ROOT), folderOf("yaml", CORE)].map(pack),
  );
  const current = await pack(await asPublished(CURRENT));
  const newer = await pack(await asPublished(NEWER));
  withoutNewer = await startRegistry([...dependencies, current]);
  withNewer = await startRegistry([...dependencies, current, newer]);
}, REAL_NPM.timeout);

afterAll(async () => {
  await Promise.all([withoutNewer.stop(), withNewer.stop()]);
  await rm(folder, { recursive: true, maxRetries: 5 });
});

describe("a published podyard that npm installed globally", REAL_NPM, () => {
  test("is brought to the newer version by the commands, run one by one in a shell", async () => {
    const { prefix, env, globalCopy } = await withCurrentInstalled(withNewer.url);

    const before = await updateCheck(globalCopy, env);
    const { commands } = answerSchema.parse(before.answer).data;
    for (const command of commands) await inShell(command, home, env);
    const version = await inShell("podyard --version", home, env);
    const skills = await inShell("podyard self skills status", home, env);
    const after = await updateCheck(globalCopy, env);

    const shownPrefix = ON_WINDOWS ? `"${prefix.replaceAll("\\", "/")}"` : `'${prefix}'`;
    expect(before).toMatchObject({
      exitCode: 0,
      answer: {
        ok: true,
        data: {
          current: CURRENT,
          latest: NEWER,
          upToDate: false,
          commands: [
            `npm install -g --prefix ${shownPrefix} podyard@${NEWER}`,
            "podyard self skills install",
          ],
          reason: null,
        },
      },
    });
    expect(version.trim()).toBe(NEWER);
    expect(JSON.parse(skills)).toMatchObject({
      data: [{ state: "current" }, { state: "current" }],
    });
    expect(after.answer).toMatchObject({
      data: { current: NEWER, latest: NEWER, upToDate: true, commands: [], reason: null },
    });
  });

  test("is up to date when the registry has the same version", async () => {
    const { env, globalCopy } = await withCurrentInstalled(withoutNewer.url);

    expect(await updateCheck(globalCopy, env)).toMatchObject({
      exitCode: 0,
      answer: {
        ok: true,
        data: { current: CURRENT, latest: CURRENT, upToDate: true, commands: [], reason: null },
      },
    });
  });

  test("reports a registry that is down", async () => {
    const { env, globalCopy } = await withCurrentInstalled(withoutNewer.url);
    const stopped = await startRegistry([]);
    await stopped.stop();

    const down = { ...env, npm_config_registry: stopped.url };

    expect(await updateCheck(globalCopy, down)).toMatchObject({
      exitCode: 4,
      answer: {
        ok: false,
        error: {
          code: "UNAVAILABLE",
          message: expect.stringContaining("ECONNREFUSED") as unknown,
          outcome: "not_applied",
          recovery: { strategy: "retry" },
          details: { cause: "network" },
        },
      },
    });
  });
});

describe("a published podyard that is a dependency of a project", REAL_NPM, () => {
  test("gives the newer version and a reason, and no command", async () => {
    const { env, prefix } = await ownMachine(withNewer.url);
    const project = await mkdtemp(join(folder, "project-"));
    onTestFinished(async () => rm(project, { recursive: true, maxRetries: 5 }));
    await writeFile(join(project, "package.json"), JSON.stringify({ private: true }));
    await inShell(`npm install podyard@${CURRENT}`, project, env);
    const copy = join(project, "node_modules", "podyard");

    const { answer, exitCode } = await updateCheck(copy, env);

    expect(answer).toMatchObject({
      ok: true,
      data: {
        current: CURRENT,
        latest: NEWER,
        upToDate: false,
        commands: [],
        reason: expect.stringContaining(`This copy runs from ${copy}`) as unknown,
      },
    });
    expect(JSON.stringify(answer)).toContain(JSON.stringify(prefix).slice(1, -1));
    expect(exitCode).toBe(0);
  });
});
