import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vitest";
import { z } from "zod";

const CORE = join(import.meta.dirname, "..", "..", "core");
const EXACT_VERSION = /^\d+\.\d+\.\d+$/u;

const { dependencies, peerDependencies, engines } = z
  .object({
    dependencies: z.record(z.string(), z.string()),
    peerDependencies: z.record(z.string(), z.string()),
    engines: z.object({ node: z.string() }),
  })
  .parse(JSON.parse(await readFile(join(CORE, "package.json"), "utf8")));

test("a CLI that installs @aclx/core gets one more package, at one version, and brings zod", () => {
  expect(dependencies).toEqual({ yaml: expect.stringMatching(EXACT_VERSION) as unknown });
  expect(Object.keys(peerDependencies)).toEqual(["zod"]);
});

test("the README names the Node and the zod that the package needs", async () => {
  const readme = await readFile(join(CORE, "README.md"), "utf8");

  expect(readme).toContain(`Node.js \`${engines.node}\``);
  expect(readme).toContain(`zod \`${String(peerDependencies["zod"])}\``);
});
