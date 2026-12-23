import { expect, test } from "vitest";

import { brokenReferences } from "./references.ts";
import { documented } from "./tests/documented.ts";

test("finds nothing when every link leads to a file of the package or to the web", async () => {
  const { packageRoot } = await documented({
    "README.md": "[Pages](docs/pages.md#cursor) and [zod](https://zod.dev)\n",
    "docs/pages.md": "[types](../dist/page.d.ts), [above](#cursor)\n",
    "dist/page.d.ts": "/** One page. */\nexport type Page = string;\n",
  });

  expect(await brokenReferences(packageRoot)).toEqual([]);
});

test("names a link that leads to no file of the package", async () => {
  const { packageRoot } = await documented({
    "docs/pages.md": "# Pages\n\nSee [types](../dist/gone.d.ts).\n",
    "dist/page.d.ts": "",
  });

  expect(await brokenReferences(packageRoot)).toEqual([
    "docs/pages.md:3: ../dist/gone.d.ts leads to no file of the package",
  ]);
});

test.each([
  { form: "a title", line: '[types](../dist/gone.d.ts "Types")' },
  { form: "a target in angle brackets", line: "[types](<../dist/gone.d.ts>)" },
  { form: "a target on the next line", line: "[types](\n../dist/gone.d.ts)" },
  { form: "a full reference", line: "[types][gone]" },
  { form: "the definition of a reference", line: "[gone]: ../dist/gone.d.ts" },
  { form: "an HTML link", line: '<a href="../dist/gone.d.ts">types</a>' },
  { form: "an HTML image", line: '<IMG src="../dist/gone.png">' },
])("refuses a link with $form, which it does not read", async ({ line }) => {
  const { packageRoot } = await documented({
    "docs/pages.md": `# Pages\n\n${line}\n`,
    "dist/page.d.ts": "",
  });

  expect(await brokenReferences(packageRoot)).toEqual([
    `docs/pages.md:3: Expected every link as [text](target), without a title, got '${line.split("\n", 1).join("")}'`,
  ]);
});

test("reads no link in a code block", async () => {
  const { packageRoot } = await documented({
    "docs/pages.md":
      "```ts\nconst first = pages[0](id);\ntype Ids = { [id: string]: Page };\n```\n",
    "dist/page.d.ts": "",
  });

  expect(await brokenReferences(packageRoot)).toEqual([]);
});

test("names a link to a file that the package does not ship", async () => {
  const { packageRoot } = await documented({
    "docs/pages.md": "See [source](../src/page.ts).\n",
    "src/page.ts": "",
    "dist/page.d.ts": "",
  });

  expect(await brokenReferences(packageRoot)).toEqual([
    "docs/pages.md:1: ../src/page.ts leads to no file of the package",
  ]);
});

test("names a declaration that points to an ADR, which the package does not ship", async () => {
  const { packageRoot } = await documented({
    "dist/modules/page.d.ts": "/** One page (ADR 0009). */\nexport type Page = string;\n",
  });

  expect(await brokenReferences(packageRoot)).toEqual([
    "dist/modules/page.d.ts:1: ADR 0009 is not in the package",
  ]);
});

test("names a link to the docs when the package leaves them out", async () => {
  const { packageRoot } = await documented({
    "package.json": JSON.stringify({ files: ["dist"] }),
    "README.md": "[Pages](docs/index.md)\n",
  });

  expect(await brokenReferences(packageRoot)).toEqual([
    "README.md:1: docs/index.md leads to no file of the package",
  ]);
});
