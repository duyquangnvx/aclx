import { platform } from "node:os";
import { join } from "node:path";

import { expect, test } from "vitest";

import { freshDirectory, installed, latest, npm, updateCheck } from "./tests/run-on.ts";

test.skipIf(platform() === "win32")(
  "a newer version gives the command that installs it where the CLI is installed",
  async () => {
    const prefix = await freshDirectory();
    const nodeModules = join(prefix, "lib", "node_modules");
    const packageRoot = await installed(nodeModules);

    const { envelope, exitCode } = await updateCheck({
      npm: npm(latest("1.5.0"), nodeModules),
      packageRoot,
    });

    expect(envelope).toMatchObject({
      ok: true,
      data: {
        current: "1.4.0",
        latest: "1.5.0",
        upToDate: false,
        commands: [`npm install -g --prefix ${prefix} @acme/shop@1.5.0`],
        reason: null,
      },
    });
    expect(exitCode).toBe(0);
  },
);
