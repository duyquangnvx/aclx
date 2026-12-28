import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, onTestFinished, test } from "vitest";

import { countCode } from "./count.ts";

async function project(files: Readonly<Record<string, string>>): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "count-"));
  onTestFinished(() => rm(directory, { recursive: true }));
  for (const [name, text] of Object.entries(files)) {
    const path = join(directory, "src", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  return directory;
}

test("names what each file sends requests with", async () => {
  const directory = await project({
    "a.ts": `import { createHttpClient } from "@aclx/core/http";\nexport const a = createHttpClient;`,
    "deep/b.ts": `import { get } from "node:http";\nexport const b = () => { get("x"); return fetch("x"); };`,
    "c.ts": `import { z } from "zod";\n// fetch("x")\nexport const c = z.string().default('fetch("x")');`,
  });

  const { requests } = await countCode(directory);

  expect(requests).toEqual([
    { file: "a.ts", uses: ["@aclx/core/http"] },
    { file: "deep/b.ts", uses: ["fetch", "node:http"] },
  ]);
});

test("leaves out blank lines, comments, imports and tests", async () => {
  const directory = await project({
    "a.ts": `import { z } from "zod";\n\n/* one\n   two */\nexport const a = z.object({\n  id: z.string(), // the ID\n});\n`,
    "a.test.ts": `export const failing = () => { throw new Error("x"); };`,
  });

  const { lines } = await countCode(directory);

  expect(lines).toEqual({ all: 3, http: 0, failures: 0, either: 0 });
});

test("counts a whole declaration, and once when it is about both", async () => {
  const directory = await project({
    "a.ts": `
export async function get(url: string) {
  try {
    return await fetch(url);
  } catch {
    return null;
  }
}
export function failed(outcome: string) {
  return outcome;
}
export const other = 1;
`,
  });

  const { lines } = await countCode(directory);

  expect(lines).toEqual({ all: 11, http: 7, failures: 10, either: 10 });
});

test("counts a command by its errors and by the statements of its handlers", async () => {
  const directory = await project({
    "get.ts": `
import { defineCommand, fail } from "@aclx/core";
export default defineCommand({
  description: "Read one",
  errors: ["NOT_FOUND"],
  run: async ({ deps: { service } }) => {
    const found = await service.read({
      path: ["x"],
      refusals: [404],
    });
    const { title } = found.value;
    if (found.status === 410) {
      return fail("NOT_FOUND");
    }
    return title;
  },
});
`,
  });

  const { lines } = await countCode(directory);

  expect(lines).toEqual({ all: 15, http: 4, failures: 5, either: 5 });
});

test("counts a helper as what every use of it is about", async () => {
  const directory = await project({
    "helpers.ts": `
const LIMIT = 10;
export function address(path: string) {
  return "http://x/" + path + LIMIT;
}
export const shared = "x";
`,
    "client.ts": `
import { address, shared } from "./helpers.js";
export const send = () => fetch(address(shared));
export const shown = shared;
`,
  });

  const { lines } = await countCode(directory);

  expect(lines).toEqual({ all: 7, http: 5, failures: 0, either: 5 });
});

test("names a file it cannot read, and counts the others", async () => {
  const directory = await project({ "a.ts": "export const = ;", "b.ts": "export const b = 1;" });

  const { unreadable, lines } = await countCode(directory);

  expect(unreadable).toEqual(["a.ts"]);
  expect(lines.all).toBe(1);
});
