import { mkdir, realpath, rename, symlink } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { freshDirectory, installed, latest, npm, updateCheck } from "./tests/setup.ts";

const LINK_TYPE = "junction";

describe("a copy that npm did not install globally", () => {
  test("gives the latest version and the reason why there is no command", async () => {
    const packageRoot = await installed(join(await freshDirectory(), "project", "node_modules"));
    const globalRoot = join(await freshDirectory(), "lib", "node_modules");

    const { envelope, exitCode } = await updateCheck({
      npm: npm(latest("1.5.0"), globalRoot),
      packageRoot,
    });

    expect(envelope).toMatchObject({
      ok: true,
      data: {
        current: "1.4.0",
        latest: "1.5.0",
        upToDate: false,
        commands: [],
        reason: `This copy runs from ${packageRoot}, and npm installs global packages into ${globalRoot}. Install 1.5.0 the way this copy was installed.`,
      },
    });
    expect(exitCode).toBe(0);
  });

  test("is a linked checkout, though the global folder holds the link", async () => {
    const checkout = await installed(join(await freshDirectory(), "checkouts"));
    const globalRoot = join(await freshDirectory(), "lib", "node_modules");
    await mkdir(join(globalRoot, "@acme"), { recursive: true });
    await symlink(checkout, join(globalRoot, "@acme", "shop"), LINK_TYPE);

    const { envelope } = await updateCheck({
      npm: npm(latest("1.5.0"), globalRoot),
      packageRoot: checkout,
    });

    expect(envelope).toMatchObject({
      data: { commands: [], reason: expect.any(String) as unknown },
    });
  });

  test("is a global package that npm installed under an alias", async () => {
    const globalRoot = join(await freshDirectory(), "lib", "node_modules");
    const packageRoot = join(globalRoot, "my-shop");
    await rename(await installed(globalRoot), packageRoot);

    const { envelope } = await updateCheck({
      npm: npm(latest("1.5.0"), globalRoot),
      packageRoot,
    });

    expect(envelope).toMatchObject({
      data: { commands: [], reason: expect.any(String) as unknown },
    });
  });
});

describe("a global copy of npm", () => {
  test("is recognised when npm names its folder through a link", async () => {
    const versions = await freshDirectory();
    const packageRoot = await installed(join(versions, "v24", "lib", "node_modules"));
    await symlink(join(versions, "v24"), join(versions, "current"), LINK_TYPE);

    const { envelope } = await updateCheck({
      npm: npm(latest("1.5.0"), join(versions, "current", "lib", "node_modules")),
      packageRoot,
    });

    expect(envelope).toMatchObject({
      data: {
        commands: [expect.stringContaining(join(versions, "current"))],
        reason: null,
      },
    });
  });

  test.each([
    { linked: ["lib"], store: ["store"] },
    { linked: ["lib", "node_modules"], store: ["a", "b", "c", "packages"] },
  ])(
    "is installed again where npm put it when $linked under the prefix is a link",
    async ({ linked, store }) => {
      const prefix = await freshDirectory();
      const globalRoot = join(prefix, "lib", "node_modules");
      const target = join(await freshDirectory(), ...store);
      await mkdir(target, { recursive: true });
      await mkdir(join(prefix, ...linked, ".."), { recursive: true });
      await symlink(target, join(prefix, ...linked), LINK_TYPE);
      const packageRoot = await realpath(await installed(globalRoot));

      const { envelope } = await updateCheck({
        npm: npm(latest("1.5.0"), globalRoot),
        packageRoot,
      });

      expect(envelope).toMatchObject({
        data: { commands: [expect.stringContaining(prefix)], reason: null },
      });
    },
  );

  test("is recognised when npm hides a UUID in the name of its folder", async () => {
    const parent = await freshDirectory();
    const prefix = join(parent, "61a997b4-ec43-44f7-ac25-5891fa07df06");
    const packageRoot = await installed(join(prefix, "lib", "node_modules"));

    const { envelope } = await updateCheck({
      npm: npm(latest("1.5.0"), join(parent, "***", "lib", "node_modules")),
      packageRoot,
    });

    expect(envelope).toMatchObject({
      data: { commands: [expect.stringContaining(prefix)], reason: null },
    });
  });
});
