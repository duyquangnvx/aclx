import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { platform, tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, onTestFinished, test } from "vitest";
import { z } from "zod";

import { runBinary } from "./binary.ts";
import { CORE, folderOf } from "./folders.ts";
import { packed, type Registry, startRegistry, type Tarball } from "./registry.ts";
import { inShell, shellEnvironment } from "./shell.ts";
import { PACKAGE_ROOT } from "./start.ts";

const REAL_NPM = { timeout: 180_000 };
const CURRENT = "1.4.0";
const NEWER = "1.5.0";
const ON_WINDOWS = platform() === "win32";
const NPM_SEES_NO_CI = { CI: "false" };

const manifestSchema = z.looseObject({
  name: z.string(),
  version: z.string(),
  files: z.array(z.string()).optional(),
});
const answerSchema = z.object({ data: z.object({ commands: z.array(z.string()) }) });

type Publishing = {
  readonly folderName?: string;
  readonly publishConfig?: Readonly<Record<string, string>>;
};

async function manifestIn(folder: string) {
  return manifestSchema.parse(JSON.parse(await readFile(join(folder, "package.json"), "utf8")));
}

const ZOD = folderOf("zod", PACKAGE_ROOT);

let folder = "";
let home = "";
let currentOnly: readonly Tarball[] = [];
let bothVersions: readonly Tarball[] = [];
let withoutNewer: Registry;
let withNewer: Registry;

async function asPublished(
  version: string,
  { folderName = `podyard-${version}`, publishConfig = {} }: Publishing = {},
): Promise<string> {
  const { private: _, files = [], ...manifest } = await manifestIn(PACKAGE_ROOT);
  const copy = join(folder, folderName);
  await Promise.all(
    files.map(async (path) => cp(join(PACKAGE_ROOT, path), join(copy, path), { recursive: true })),
  );
  const versions = [CORE, ZOD].map(async (dependency) => {
    const { name, version: installed } = await manifestIn(dependency);
    return [name, installed] as const;
  });
  const dependencies = Object.fromEntries(await Promise.all(versions));
  await writeFile(
    join(copy, "package.json"),
    JSON.stringify({ ...manifest, version, files, dependencies, publishConfig }),
  );
  return copy;
}

async function installedFrom(installRegistry: string, published: Publishing): Promise<Tarball> {
  const copy = await asPublished(CURRENT, published);
  const definition = join(copy, "dist", "cli.js");
  const built = await readFile(definition, "utf8");
  const name = 'name: "podyard",';
  if (!built.includes(name)) throw new Error(`Expected ${name} in ${definition}`);
  const declared = `${name} installRegistry: ${JSON.stringify(installRegistry)},`;
  await writeFile(definition, built.replace(name, declared));
  return packed(copy, folder);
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
  if (!`${stdout}${stderr}`.startsWith("{"))
    throw new Error(`Expected an Envelope, got ${stdout}${stderr}`);
  return { answer: JSON.parse(`${stdout}${stderr}`) as unknown, exitCode };
}

async function registryOfTest(...held: Parameters<typeof startRegistry>): Promise<Registry> {
  const registry = await startRegistry(...held);
  onTestFinished(registry.stop);
  return registry;
}

beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), "podyard-update-")));
  home = join(folder, "home");
  await mkdir(home);
  currentOnly = [
    await packed(CORE, folder),
    await packed(ZOD, folder),
    await packed(folderOf("yaml", CORE), folder),
    await packed(await asPublished(CURRENT), folder),
  ];
  bothVersions = [...currentOnly, await packed(await asPublished(NEWER), folder)];
  withoutNewer = await startRegistry(currentOnly);
  withNewer = await startRegistry(bothVersions);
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

  test("reports a registry that is down, though it answered npm before", async () => {
    const registry = await startRegistry(currentOnly);
    const { env, globalCopy } = await withCurrentInstalled(registry.url);
    await inShell(`npm view -g podyard@latest version`, home, env);
    const before = await updateCheck(globalCopy, env);
    await registry.stop();

    expect(before.exitCode).toBe(0);
    expect(await updateCheck(globalCopy, env)).toMatchObject({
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

describe(
  "a podyard that people install from another registry than it is published to",
  REAL_NPM,
  () => {
    test("is upgraded from the first, and nothing is asked of the second", async () => {
      const mirror = await registryOfTest(bothVersions);
      const publishedTo = await registryOfTest(bothVersions);
      const current = await installedFrom(mirror.url, {
        folderName: "podyard-behind-a-mirror",
        publishConfig: { registry: publishedTo.url },
      });
      const personal = await registryOfTest([...currentOnly, current]);
      const { env: machine, globalCopy } = await withCurrentInstalled(personal.url);
      const ownHome = await mkdtemp(join(folder, "home-"));
      const env = { ...machine, HOME: ownHome, USERPROFILE: ownHome };

      await inShell("podyard self skills install", ownHome, env);
      const skill = await readFile(
        join(ownHome, ".agents", "skills", "podyard", "SKILL.md"),
        "utf8",
      );
      const { answer } = await updateCheck(globalCopy, env);
      const { commands } = answerSchema.parse(answer).data;
      for (const command of commands) await inShell(command, ownHome, env);
      const version = await inShell("podyard --version", ownHome, env);

      expect(skill).toContain(`install it with npm install -g --registry=${mirror.url} podyard'`);
      expect(answer).toMatchObject({ data: { current: CURRENT, latest: NEWER, upToDate: false } });
      expect(commands[0]).toContain(` --registry=${mirror.url} podyard@${NEWER}`);
      expect(version.trim()).toBe(NEWER);
      expect(publishedTo.asked).toEqual([]);
    });
  },
);

describe("a published podyard that asks", REAL_NPM, () => {
  let installed: Machine;

  beforeAll(async () => {
    installed = await withCurrentInstalled(withoutNewer.url);
  }, REAL_NPM.timeout);

  async function askWith(configuration: Readonly<Record<string, string>>) {
    return updateCheck(installed.globalCopy, { ...installed.env, ...configuration });
  }

  test("sends one request to the registry, and none about npm itself", async () => {
    const registry = await registryOfTest(bothVersions);

    const { answer } = await askWith({ ...NPM_SEES_NO_CI, npm_config_registry: registry.url });

    expect(answer).toMatchObject({ data: { latest: NEWER, upToDate: false } });
    expect(registry.asked).toEqual(["podyard"]);
  });

  test("hears from a registry without podyard that it is NOT_FOUND", async () => {
    const registry = await registryOfTest([]);

    expect(await askWith({ npm_config_registry: registry.url })).toMatchObject({
      exitCode: 1,
      answer: {
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: expect.stringMatching(
            /^The registry does not know the package podyard\. .* npm says: Not Found/u,
          ) as unknown,
          outcome: "not_applied",
          recovery: { strategy: "none" },
        },
      },
    });
  });

  test("needs a person when the registry wants a sign-in", async () => {
    const registry = await registryOfTest(currentOnly, "private");

    expect(await askWith({ npm_config_registry: registry.url })).toMatchObject({
      exitCode: 1,
      answer: {
        ok: false,
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringMatching(/ npm says: 401 Unauthorized .* \(E401\)$/u) as unknown,
          outcome: "not_applied",
          recovery: { strategy: "manual" },
        },
      },
    });
  });

  test("needs a person when their .npmrc keeps npm offline", async () => {
    const userconfig = join(folder, "offline.npmrc");
    await writeFile(userconfig, "offline=true\n");

    expect(await askWith({ npm_config_userconfig: userconfig })).toMatchObject({
      exitCode: 1,
      answer: {
        ok: false,
        error: {
          code: "USER_ACTION_REQUIRED",
          message: expect.stringMatching(/ npm says: .* \(ENOTCACHED\)$/u) as unknown,
          recovery: { strategy: "manual" },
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
