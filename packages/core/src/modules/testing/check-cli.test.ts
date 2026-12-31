import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";
import { expect, onTestFinished, test } from "vitest";

import {
  type Cli,
  type CommandLoader,
  defineCli,
  defineCommand,
  defineGroup,
  type Example,
  t,
} from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { checkCli } from "../../testing.ts";

const PACKAGE_ROOT = join(import.meta.dirname, "tests", "typed");

const closeInput = {
  id: z.string(),
  reason: z.string().optional(),
  labels: z.array(z.string()).nullable().optional(),
  photo: t.file().optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
};

const close = defineCommand({
  description: "Close an issue",
  input: closeInput,
  output: z.object({}),
  execution: { effect: "write", idempotency: "natural" },
  cli: { positional: ["id"] },
  examples: [
    { description: "Close an issue", input: { id: "42" } },
    { description: "Say why", input: { id: "-42", reason: "it's a duplicate" } },
    { description: "Clear its labels", input: { id: "42", labels: null } },
    { description: "Attach a photo that need not exist", input: { id: "42", photo: "./a.png" } },
  ],
  run: () => ({}),
});

const sound = defineCli({
  name: "tracker",
  commands: {
    issue: defineGroup({
      description: "Work with issues",
      commands: { close: async () => ({ input: close.input, default: close }) },
    }),
  },
});

test("a sound CLI has no problems, and its Dependencies factory is never loaded", async () => {
  const loads: string[] = [];
  const withDeps: Cli = {
    ...sound,
    deps: {
      errors: ["AUTH_REQUIRED"],
      load: async () => {
        loads.push("deps");
        return Promise.reject(new Error("checkCli must not build the Dependencies"));
      },
    },
  };

  expect(await checkCli(withDeps, { packageRoot: PACKAGE_ROOT })).toEqual([]);
  expect(loads).toEqual([]);
});

function single(name: string, loader: CommandLoader): Cli {
  return defineCli({ name: "tracker", commands: { [name]: loader } });
}

test("reports a command whose module fails to load, once, keyed by its Command path", async () => {
  const cause = new TypeError("defineCommand() expected plan and planOutput together");
  const cli = defineCli({
    name: "tracker",
    commands: {
      issue: defineGroup({
        description: "Work with issues",
        commands: { close: async () => Promise.reject(cause) },
      }),
    },
  });

  expect(await checkCli(cli, { packageRoot: PACKAGE_ROOT })).toEqual([
    {
      path: "issue close",
      message: "Its module failed to load: defineCommand() expected plan and planOutput together",
      thrown: cause,
    },
  ]);
});

test("reports a module whose input export is not the object it passes to defineCommand", async () => {
  const cli = single("close", async () => ({ input: { ...close.input }, default: close }));

  expect(await checkCli(cli, { packageRoot: PACKAGE_ROOT })).toEqual([
    {
      path: "close",
      message: "Its module's input export is not the object it passes to defineCommand",
    },
  ]);
});

test("reports a --schema that cannot be generated", async () => {
  const dated = defineCommand({
    description: "Show when",
    input: {},
    output: z.object({ at: z.date() }),
    execution: { effect: "read" },
    run: () => ({ at: new Date(0) }),
  });
  const cli = single("when", async () => ({ input: dated.input, default: dated }));

  expect(await checkCli(cli, { packageRoot: PACKAGE_ROOT })).toEqual([
    {
      path: "when",
      message: "--schema failed: Date cannot be represented in JSON Schema",
      thrown: expect.any(Error) as unknown,
    },
  ]);
});

test("reports what --context warns about", async () => {
  const cli: Cli = {
    ...sound,
    context: () => {
      throw new Error("no token");
    },
  };

  expect(await checkCli(cli, { packageRoot: join(PACKAGE_ROOT, "commands") })).toEqual([
    {
      path: "",
      message: `--context warns MISSING_VERSION: Expected a string version in ${join(PACKAGE_ROOT, "commands", "package.json")}: ENOENT: no such file or directory, open '${join(PACKAGE_ROOT, "commands", "package.json")}'`,
    },
    { path: "", message: "--context warns CONTEXT_FAILED: The context extension threw" },
  ]);
});

test("reports every declared Shipped resource that is missing", async () => {
  const cli: Cli = {
    ...sound,
    docs: "./missing-docs",
    changelog: "./MISSING.md",
    skills: "./missing-skills",
  };

  expect(await checkCli(cli, { packageRoot: PACKAGE_ROOT })).toEqual(
    [
      ["directory", "missing-docs"],
      ["file", "MISSING.md"],
      ["directory", "missing-skills"],
    ].map(([kind = "", name = ""]) => ({
      path: "",
      message: `A declared Shipped resource is missing: Expected a ${kind} at ${join(PACKAGE_ROOT, name)}`,
    })),
  );
});

function withExamples(examples: readonly Example[]): Cli {
  const command: LoadedCommand = { ...close, examples };
  return single("close", async () => ({ input: command.input, default: command }));
}

test("reports an Example that fails the input schema's refinements, keyed by its index", async () => {
  const numbered = defineCommand({
    description: "Close an issue",
    input: { id: z.string().regex(/^\d+$/v, "Expected digits") },
    output: z.object({}),
    execution: { effect: "read" },
    examples: [
      { description: "Close one", input: { id: "42" } },
      { description: "Close a name", input: { id: "abc" } },
    ],
    run: () => ({}),
  });
  const cli = single("close", async () => ({ input: numbered.input, default: numbered }));

  expect(await checkCli(cli, { packageRoot: PACKAGE_ROOT })).toEqual([
    {
      path: "close",
      example: 1,
      message: "Its input does not pass the input schema: id: Expected digits",
    },
  ]);
});

function strayOutput(text: string): string {
  return `Stray output: code of the CLI wrote ${JSON.stringify(text)} to the process's standard output, which carries only the Envelope`;
}

const noisy: CommandLoader = async () => {
  // oxlint-disable-next-line eslint/no-restricted-globals -- The module writes Stray output on purpose.
  console.log("loading");
  return { input: close.input, default: close };
};

test("reports what the CLI prints: a module under its Command path, and the context under none", async () => {
  const cli: Cli = {
    name: "tracker",
    commands: {
      issue: defineGroup({
        description: "Work with issues",
        commands: {
          close: noisy,
        },
      }),
      quiet: async () => ({ input: close.input, default: close }),
    },
    context: () => {
      // oxlint-disable-next-line eslint/no-restricted-globals -- The extension writes Stray output on purpose.
      console.log("asked");
      return null;
    },
  };

  const problems = await checkCli(cli, { packageRoot: PACKAGE_ROOT });

  expect(problems).toEqual([
    {
      path: "issue close",
      message: strayOutput("loading\n"),
      thrown: expect.any(Error) as unknown,
    },
    { path: "", message: strayOutput("asked\n"), thrown: expect.any(Error) as unknown },
  ]);
});

test("reports a module that prints on every load once, though the help of its parent loads it too", async () => {
  const cli: Cli = {
    name: "tracker",
    commands: {
      top: noisy,
      issue: defineGroup({ description: "Work with issues", commands: { close: noisy } }),
    },
  };

  const problems = await checkCli(cli, { packageRoot: PACKAGE_ROOT });

  expect(problems.map(({ path }) => path)).toEqual(["top", "issue close"]);
});

const SCHEMA_BUG = new Error("the schema is broken");

test.each([
  {
    fault: "throws",
    refinement: () => {
      throw SCHEMA_BUG;
    },
    message: "Its input schema threw: the schema is broken",
    thrown: SCHEMA_BUG,
  },
  {
    fault: "is asynchronous",
    refinement: async () => Promise.resolve(true),
    message: expect.stringMatching(
      /^Its input schema threw: A schema returned a Promise .* Make every \.refine\(\) and \.transform\(\) in it synchronous/v,
    ) as unknown,
    thrown: expect.any(TypeError) as unknown,
  },
])(
  "reports an Example whose input schema $fault, and goes on",
  async ({ refinement, message, thrown }) => {
    const checked: LoadedCommand = {
      ...close,
      input: { id: z.string().refine(refinement) },
      examples: [{ description: "Close one", input: { id: "42" } }],
    };
    const cli = defineCli({
      name: "tracker",
      commands: {
        checked: async () => ({ input: checked.input, default: checked }),
        broken: async () => Promise.reject(SCHEMA_BUG),
      },
    });

    expect(await checkCli(cli, { packageRoot: PACKAGE_ROOT })).toEqual([
      { path: "checked", example: 0, message, thrown },
      expect.objectContaining({ path: "broken" }),
    ]);
  },
);

test("reports an Example whose input is not JSON", async () => {
  const problems = await checkCli(
    withExamples([{ description: "Name a day", input: { id: "42", meta: { at: new Date(0) } } }]),
    { packageRoot: PACKAGE_ROOT },
  );

  expect(problems).toContainEqual({
    path: "close",
    example: 0,
    message: expect.stringContaining("Its input cannot be rendered as a command line:") as unknown,
    thrown: expect.any(TypeError) as unknown,
  });
});

test("reports an Example whose rendered command line does not bind", async () => {
  const problems = await checkCli(
    withExamples([
      {
        description: "Read a photo and the labels from stdin",
        input: { id: "42", photo: "-", labels: null },
      },
    ]),
    { packageRoot: PACKAGE_ROOT },
  );

  expect(problems).toEqual([
    {
      path: "close",
      example: 0,
      message: expect.stringMatching(
        /^It renders as tracker close --input - <<'ACLX_INPUT'\n.*\nACLX_INPUT, which does not bind: Only one argument may read stdin/v,
      ) as unknown,
    },
  ]);
});

test("an Example with fields left undefined round-trips", async () => {
  const problems = await checkCli(
    withExamples([{ description: "Close one", input: { id: "42", reason: undefined } }]),
    { packageRoot: PACKAGE_ROOT },
  );

  expect(problems).toEqual([]);
});

async function checkedAs(
  manifest: Readonly<Record<string, unknown>>,
  declared: Pick<Cli, "installRegistry"> = {},
) {
  const packageRoot = await mkdtemp(join(tmpdir(), "aclx-check-cli-"));
  onTestFinished(async () => rm(packageRoot, { recursive: true, force: true }));
  const path = join(packageRoot, "package.json");
  await writeFile(path, JSON.stringify({ version: "1.0.0", ...manifest }));
  const withoutSkills = defineCli({ name: "tracker", commands: {}, skills: false, ...declared });
  return { path, problems: await checkCli(withoutSkills, { packageRoot }) };
}

test.each([
  "https://ana:s3cret@npm.acme.example/",
  "https://npm.acme.example/a'b/",
  "ssh://s3cret/",
])("reports a registry that no command can name, without showing it: %s", async (registry) => {
  const { path, problems } = await checkedAs({
    name: "@acme/tracker",
    publishConfig: { registry },
  });

  expect(problems).toEqual([
    {
      path: "",
      message: `The registry of its package cannot be used: Expected the registry in the publishConfig of ${path} to be an http or https address without a user, a query or a character that a shell reads`,
    },
  ]);
});

test.each([
  ["publishes to a registry of its own", { registry: "https://npm.acme.example/" }, {}],
  ["publishes to npm's default registry", {}, {}],
  ["is private", { registry: "ssh://npm.acme.example/" }, { private: true }],
  ["has no name", { registry: "ssh://npm.acme.example/" }, { name: undefined }],
])("finds no fault with a package that %s", async (_, publishConfig, manifest) => {
  const { problems } = await checkedAs({ name: "@acme/tracker", publishConfig, ...manifest });

  expect(problems).toEqual([]);
});

test("finds no fault with the registry a package publishes to when the CLI is installed from another", async () => {
  const { problems } = await checkedAs(
    { name: "@acme/tracker", publishConfig: { registry: "ssh://publish.acme.example/" } },
    { installRegistry: "https://npm.acme.example/" },
  );

  expect(problems).toEqual([]);
});
