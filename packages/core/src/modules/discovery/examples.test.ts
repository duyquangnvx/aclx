import { z } from "zod";
import { expect, test } from "vitest";

import { defineCli, defineCommand, defineGroup } from "../../index.ts";
import { testCli } from "../../testing.ts";

const input = {
  id: z.string(),
  reason: z.string().optional(),
  labels: z.array(z.string()).nullable().optional(),
};

const close = defineCommand({
  description: "Close an issue",
  input,
  output: z.object({}),
  execution: { effect: "write", idempotency: "natural" },
  cli: { positional: ["id"] },
  examples: [
    { description: "Close an issue", input: { id: "42" } },
    { description: "Say why", input: { id: "42", reason: "it's a duplicate" } },
    { description: "Clear its labels", input: { id: "42", labels: null } },
  ],
  run: () => ({}),
});

const show = defineCommand({
  description: "Show the status",
  input: {},
  output: z.object({}),
  execution: { effect: "read" },
  run: () => ({}),
});

const cli = defineCli({
  name: "tracker",
  commands: {
    issue: defineGroup({
      description: "Work with issues",
      commands: { close: async () => ({ input: close.input, default: close }) },
    }),
    show: async () => ({ input: show.input, default: show }),
  },
});

async function stdoutOf(argv: readonly string[]): Promise<string> {
  const result = await testCli(cli).run(argv);
  expect(result).toMatchObject({ exitCode: 0, stderr: "" });
  return result.stdout;
}

test("leaf --help shows each Example as a comment and its Bash command line, in declaration order, after Execution", async () => {
  const text = await stdoutOf(["issue", "close", "--help"]);

  expect(text).toContain(`Execution: write, idempotency natural

Examples:
  # Close an issue
  tracker issue close 42

  # Say why
  tracker issue close --reason 'it'\\''s a duplicate' 42

  # Clear its labels
  tracker issue close --input - <<'ACLX_INPUT'
{"id":"42","labels":null}
ACLX_INPUT

Returns (paths for --value):
`);
});

test("leaf --help has no Examples section for a command that declares none", async () => {
  expect(await stdoutOf(["show", "--help"])).not.toContain("Examples:");
});

test("leaf --schema carries the Examples as data", async () => {
  const result = await testCli(cli).run(["issue", "close", "--schema"]);

  expect(result.envelope).toMatchObject({
    ok: true,
    data: {
      examples: [
        { description: "Close an issue", input: { id: "42" } },
        { description: "Say why", input: { id: "42", reason: "it's a duplicate" } },
        { description: "Clear its labels", input: { id: "42", labels: null } },
      ],
    },
  });
});

test("Examples appear in no group index and not in --context", async () => {
  const outputs = await Promise.all(
    [["--help"], ["--schema"], ["issue", "--help"], ["issue", "--schema"], ["--context"]].map(
      async (argv) => stdoutOf(argv),
    ),
  );

  for (const output of outputs) {
    expect(output).not.toMatch(/example|Say why/iv);
  }
});
