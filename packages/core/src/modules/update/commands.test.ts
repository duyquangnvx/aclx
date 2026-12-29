import { mkdir } from "node:fs/promises";
import { platform as currentPlatform } from "node:os";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { defineCli } from "../../index.ts";
import { freshDirectory, installed, latest, npm, SHOP, updateCheck } from "./tests/run-on.ts";

const ON_WINDOWS = currentPlatform() === "win32";
const REGISTRY = "https://npm.acme.example/";

type Given = {
  readonly folder?: string;
  readonly manifest?: Readonly<Record<string, unknown>>;
  readonly platform?: NodeJS.Platform;
};

async function globalCopy({ folder = "npm", manifest = SHOP, platform = "linux" }: Given = {}) {
  const prefix = join(await freshDirectory(), folder);
  const parts = platform === "win32" ? ["node_modules"] : ["lib", "node_modules"];
  const nodeModules = join(prefix, ...parts);
  const packageRoot = await installed(nodeModules, manifest);
  return { prefix, on: { packageRoot, npm: npm(latest("1.5.0"), nodeModules), platform } };
}

describe("the skills of the CLI", () => {
  test("are installed again by a second command when the CLI ships some", async () => {
    const { on } = await globalCopy();
    await mkdir(join(on.packageRoot, "skills"));

    const { envelope } = await updateCheck(on);

    expect(envelope).toMatchObject({
      data: {
        commands: [expect.stringMatching(/^npm install -g /u), "shop self skills install"],
      },
    });
  });

  test("need no command when the CLI turned them off", async () => {
    const { on } = await globalCopy();
    await mkdir(join(on.packageRoot, "skills"));
    const cli = defineCli({ name: "shop", commands: {}, skills: false });

    const { envelope } = await updateCheck({ ...on, cli });

    expect(envelope).toMatchObject({
      data: { commands: [expect.stringMatching(/^npm install -g /u)] },
    });
  });
});

describe.skipIf(ON_WINDOWS)("a prefix that a shell would split or expand", () => {
  test.each(["Ana B", "$HOME", "a`b"])("is quoted for a POSIX shell: %s", async (folder) => {
    const { prefix, on } = await globalCopy({ folder });

    const { envelope } = await updateCheck(on);

    expect(envelope).toMatchObject({
      data: { commands: [`npm install -g --prefix '${prefix}' @acme/shop@1.5.0`] },
    });
  });
});

function slashed(path: string): string {
  return path.replaceAll("\\", "/");
}

describe("on Windows", () => {
  test("a prefix with a space is in double quotes, which cmd, PowerShell and Bash all take", async () => {
    const { prefix, on } = await globalCopy({ folder: "Ana B", platform: "win32" });

    const { envelope } = await updateCheck(on);

    expect(envelope).toMatchObject({
      data: { commands: [`npm install -g --prefix "${slashed(prefix)}" @acme/shop@1.5.0`] },
    });
  });

  test.skipIf(ON_WINDOWS)("a double quote never ends the quotes", async () => {
    const { prefix, on } = await globalCopy({ folder: 'Ana" B', platform: "win32" });

    const { envelope } = await updateCheck(on);

    expect(envelope).toMatchObject({
      data: { commands: [`npm install -g --prefix '${slashed(prefix)}' @acme/shop@1.5.0`] },
    });
  });

  test("a prefix that Bash and PowerShell would expand is in single quotes", async () => {
    const { prefix, on } = await globalCopy({ folder: "$HOME", platform: "win32" });

    const { envelope } = await updateCheck(on);

    expect(envelope).toMatchObject({
      data: { commands: [`npm install -g --prefix '${slashed(prefix)}' @acme/shop@1.5.0`] },
    });
  });
});

describe("the registry that package.json publishes to", () => {
  test("is asked and named for the scope of the package", async () => {
    const manifest = { ...SHOP, publishConfig: { registry: REGISTRY, access: "restricted" } };
    const { on } = await globalCopy({ manifest });

    const { envelope } = await updateCheck(on);

    const flag = `--@acme:registry=${REGISTRY}`;
    expect(on.npm.asked[0]).toContain(flag);
    expect(envelope).toMatchObject({
      data: {
        commands: [expect.stringMatching(new RegExp(` ${flag} @acme/shop@1\\.5\\.0$`, "u"))],
      },
    });
  });

  test("is asked and named for every package when the name has no scope", async () => {
    const manifest = { name: "shop", version: "1.4.0", publishConfig: { registry: REGISTRY } };
    const { on } = await globalCopy({ manifest });

    const { envelope } = await updateCheck(on);

    const flag = `--registry=${REGISTRY}`;
    expect(on.npm.asked[0]).toContain(flag);
    expect(envelope).toMatchObject({
      data: { commands: [expect.stringMatching(new RegExp(` ${flag} shop@1\\.5\\.0$`, "u"))] },
    });
  });

  test.each([
    ["none", { access: "public" }],
    ["npm's default", { registry: "https://registry.npmjs.org" }],
  ])("is left to the configuration of npm when package.json names %s", async (_, publishConfig) => {
    const { on } = await globalCopy({ manifest: { ...SHOP, publishConfig } });

    const { envelope } = await updateCheck(on);

    expect(JSON.stringify([envelope, on.npm.asked])).not.toContain("registry");
  });
});
