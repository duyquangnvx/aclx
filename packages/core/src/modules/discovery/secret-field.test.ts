import { join } from "node:path";

import { expect, test } from "vitest";
import { z } from "zod";

import { defineCli, defineCommand } from "../../index.ts";
import { checkCli, testCli } from "../../testing.ts";

const PACKAGE = join(import.meta.dirname, "tests", "packages", "full");

const protect = defineCommand({
  description: "Protect a page",
  input: {
    page: z.string().describe("The page"),
    password: z.string().nullable().describe("What a reader has to give, or null for none"),
    tag: z.array(z.string()).optional(),
  },
  output: z.null(),
  execution: { effect: "write", idempotency: "natural" },
  cli: { positional: ["page"], secret: ["password"] },
  examples: [
    { description: "Protect a page", input: { page: "home", password: "correct horse" } },
    {
      description: "Protect it and take its tags away",
      input: { page: "home", password: "correct horse", tag: [] },
    },
    { description: "Open it again", input: { page: "home", password: null } },
  ],
  run: () => null,
});

const cli = defineCli({
  name: "fixture",
  commands: { protect: async () => ({ input: protect.input, default: protect }) },
});

test("--help shows a Secret field in its file form alone, in the Examples too", async () => {
  const { stdout } = await testCli(cli).run(["protect", "--help"]);

  expect(stdout).toBe(`Protect a page

Usage: fixture protect <page> [options]

Arguments:
  <page>  string; The page

Options:
  --password-file <path|->  What a reader has to give, or null for none; required
  --tag <string>...         repeat for more

Execution: write, idempotency natural

Examples:
  # Protect a page
  fixture protect --password-file password.txt home

  # Protect it and take its tags away
  fixture protect --password-file password.txt --input - <<'ACLX_INPUT'
{"page":"home","tag":[]}
ACLX_INPUT

  # Open it again
  fixture protect --input - <<'ACLX_INPUT'
{"page":"home","password":null}
ACLX_INPUT

Returns (paths for --value):
  (the whole of data)  null; not for --value

Full contract: fixture protect --schema
`);
});

test("--schema marks a Secret field writeOnly and gives its file form alone", async () => {
  const { envelope } = await testCli(cli).run(["protect", "--schema"]);

  expect(envelope).toMatchObject({ ok: true });
  expect(envelope).toHaveProperty("data.input.properties.password", {
    type: ["string", "null"],
    description: "What a reader has to give, or null for none",
    writeOnly: true,
    "aclx-file-flag": "--password-file",
  });
});

test("checkCli takes an Example that holds a value for a Secret field", async () => {
  expect(await checkCli(cli, { packageRoot: PACKAGE })).toEqual([]);
});
