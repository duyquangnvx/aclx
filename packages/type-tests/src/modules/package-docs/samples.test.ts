import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vitest";

import { writeDocSamples } from "./samples.ts";
import { documented } from "./tests/documented.ts";

const BASE_CONFIG = join(import.meta.dirname, "tsconfig.base.json");

test("writes a sample to the file its first line names, one program for the README and one for the docs", async () => {
  const { packageRoot, out } = await documented({
    "README.md": "# Package\n\n```ts\n// src/main.ts\nexport const first = 1;\n```\n\nText.\n",
    "docs/pages.md": "```sh\nnpm test\n```\n\n```ts\n// src/commands/list.ts\nexport {};\n```\n",
  });

  await writeDocSamples(packageRoot, out, BASE_CONFIG);

  expect(await readFile(join(out, "readme/src/main.ts"), "utf8")).toBe(
    "// src/main.ts\nexport const first = 1;\n",
  );
  expect(await readFile(join(out, "docs/src/commands/list.ts"), "utf8")).toBe(
    "// src/commands/list.ts\nexport {};\n",
  );
});

test("refuses a sample that names no file", async () => {
  const { packageRoot, out } = await documented({
    "docs/pages.md": "# Pages\n\n```ts\nconst loose = 1;\n```\n",
  });

  await expect(writeDocSamples(packageRoot, out, BASE_CONFIG)).rejects.toThrow(
    "docs/pages.md:3: Expected the sample to start with the file it goes in, such as // src/cli.ts",
  );
});

test.each(["typescript", "js", ""])(
  "refuses a code block marked '%s', which nothing would check",
  async (language) => {
    const { packageRoot, out } = await documented({
      "docs/pages.md": `# Pages\n\n\`\`\`${language}\nconst loose = 1;\n\`\`\`\n`,
    });

    await expect(writeDocSamples(packageRoot, out, BASE_CONFIG)).rejects.toThrow(
      `docs/pages.md:3: Expected a code block in ts, sh, json, md or text, got '${language}'`,
    );
  },
);

test.each(["  ```ts", "~~~ts", "````ts"])(
  "refuses the fence '%s', which it cannot read",
  async (fence) => {
    const { packageRoot, out } = await documented({
      "docs/pages.md": `# Pages\n\n${fence}\nconst loose = 1;\n`,
    });

    await expect(writeDocSamples(packageRoot, out, BASE_CONFIG)).rejects.toThrow(
      "docs/pages.md:3: Expected a fence of three backticks at the start of the line",
    );
  },
);

test("refuses a code block that never ends", async () => {
  const { packageRoot, out } = await documented({
    "docs/pages.md": "# Pages\n\n```ts\n// src/a.ts\n",
  });

  await expect(writeDocSamples(packageRoot, out, BASE_CONFIG)).rejects.toThrow(
    "docs/pages.md:3: Expected the code block to end",
  );
});

test("refuses two samples of the docs for one file", async () => {
  const sample = "```ts\n// src/cli.ts\nexport {};\n```\n";
  const { packageRoot, out } = await documented({ "docs/a.md": sample, "docs/b.md": sample });

  await expect(writeDocSamples(packageRoot, out, BASE_CONFIG)).rejects.toThrow(
    "docs/b.md:1: Expected one sample for src/cli.ts, and docs/a.md:1 has another",
  );
});
