import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { z } from "zod";
import { afterAll, describe, expect, test } from "vitest";

import { defineCli, defineCommand, t } from "../../index.ts";
import { type TestOptions, testCli } from "../../testing.ts";

const directory = mkdtempSync(join(tmpdir(), "aclx-secrets-"));

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function fileWith(name: string, text: string): string {
  const path = join(directory, name);
  writeFileSync(path, text);
  return path;
}

const protect = defineCommand({
  description: "Protect a page",
  input: {
    page: z.string(),
    password: z.string(),
    hint: z.string().optional(),
  },
  output: z.object({ input: z.record(z.string(), z.unknown()) }),
  execution: { effect: "read" },
  cli: { positional: ["page"], secret: ["password"] },
  run: ({ input }) => ({ input }),
});

const app = defineCli({
  name: "fixture",
  commands: { protect: async () => ({ input: protect.input, default: protect }) },
});

async function ran(argv: readonly string[], options?: TestOptions) {
  const { envelope, stdout, stderr } = await testCli(app, options).run(["protect", ...argv]);
  if (envelope === null) throw new Error("Expected an Envelope");
  return { envelope, written: stdout + stderr };
}

async function password(argv: readonly string[], options?: TestOptions): Promise<unknown> {
  const { envelope } = await ran(["home", ...argv], options);
  return envelope;
}

function given(value: string) {
  return { ok: true, data: { input: { page: "home", password: value } } };
}

async function issues(argv: readonly string[], options?: TestOptions): Promise<unknown> {
  const { envelope } = await ran(argv, options);
  return envelope.ok || envelope.error.code !== "INVALID_INPUT" ? envelope : envelope.error.issues;
}

describe("a Secret field takes its value", () => {
  test("from a file", async () => {
    const path = fileWith("password.txt", "hunter2");

    expect(await password(["--password-file", path])).toMatchObject(given("hunter2"));
  });

  test("from stdin with '-'", async () => {
    expect(await password(["--password-file", "-"], { stdin: "hunter2" })).toMatchObject(
      given("hunter2"),
    );
  });

  test("from the Input document under its key", async () => {
    const stdin = JSON.stringify({ page: "home", password: "hunter2" });

    expect((await ran(["--input", "-"], { stdin })).envelope).toMatchObject(given("hunter2"));
  });

  test.each([
    ["one line ending at the end", "hunter2\n", "hunter2"],
    ["one Windows line ending at the end", "hunter2\r\n", "hunter2"],
    ["only the last of two line endings", "hunter2\n\n", "hunter2\n"],
    ["no white space", " hunter2 \t", " hunter2 \t"],
    ["no lone carriage return", "hunter2\r", "hunter2\r"],
    ["no line ending within", "line 1\r\nline 2\n", "line 1\r\nline 2"],
    ["no byte order mark", "\uFEFFhunter2", "\uFEFFhunter2"],
  ])("from a file and stdin, of which it removes %s", async (_, text, value) => {
    const path = fileWith("ending.txt", text);

    expect(await password(["--password-file", path])).toMatchObject(given(value));
    expect(await password(["--password-file", "-"], { stdin: text })).toMatchObject(given(value));
  });
});

describe("a Secret field on the command line", () => {
  const REFUSED = {
    path: ["password"],
    kind: "invalid",
    message:
      "--password takes no value on the command line, where other processes can see it; give it through --password-file <path|->",
  };

  test.each([
    ["as the next word", ["home", "--password", "hunter2"]],
    ["after =", ["home", "--password=hunter2"]],
  ])("fails with the form to use when its value is given %s", async (_, argv) => {
    const { envelope, written } = await ran(argv);

    expect(envelope).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await issues(argv)).toEqual([REFUSED]);
    expect(written).not.toContain("hunter2");
  });

  test("fails with the form to use when it has no value", async () => {
    expect(await issues(["home", "--password"])).toEqual([REFUSED]);
  });
});

describe("an argument that may be a misplaced secret is not repeated", () => {
  test.each([
    [
      "an extra word",
      ["home", "correct", "horse"],
      [
        "Unexpected argument 2, not shown because it may be a secret",
        "Unexpected argument 3, not shown because it may be a secret",
      ],
    ],
    [
      "the value of an unknown flag",
      ["home", "--pasword=hunter2"],
      ["Unknown flag '--pasword'; did you mean '--password-file <path|->'?"],
    ],
    ["a value joined to a letter", ["home", "-phunter2"], ["Unknown flag '-p'"]],
  ])("as %s", async (_, argv, messages) => {
    const found = [
      ...messages.map((message) => expect.objectContaining({ message }) as unknown),
      { path: ["password"], kind: "missing", message: "Missing --password-file" },
    ];

    expect(await issues(argv)).toEqual(found);
  });

  test("as text of an Input document that is not JSON", async () => {
    const { envelope, written } = await ran(["--input", "-"], { stdin: '{"password":hunter2}' });

    expect(envelope).toMatchObject({
      error: {
        issues: [
          {
            path: [],
            kind: "invalid",
            message:
              "--input: Expected JSON text; the parser's own message is left out because it may quote a secret",
          },
        ],
      },
    });
    expect(written).not.toContain("hunter2");
  });
});

describe("cli.secret at defineCommand", () => {
  type Shape = Readonly<Record<string, z.core.$ZodType>>;
  type Options = {
    readonly positional?: readonly string[];
    readonly file?: readonly string[];
    readonly secret: readonly string[];
    readonly alias?: Readonly<Record<string, "p">>;
  };

  function define(input: Shape, cli: Options) {
    return defineCommand({
      description: "Bind",
      input,
      output: z.null(),
      execution: { effect: "read" },
      cli,
      run: () => null,
    });
  }

  const pin = z.string();

  test.each<[string, Shape, Options, string]>([
    [
      "a field that is not a string",
      { pin: z.number() },
      { secret: ["pin"] },
      "cli.secret 'pin' must name a string field",
    ],
    [
      "a Resource type",
      { pin: t.file() },
      { secret: ["pin"] },
      "cli.secret 'pin' must name a string field",
    ],
    [
      "a positional",
      { pin },
      { positional: ["pin"], secret: ["pin"] },
      "cli.secret 'pin' names a positional, whose value is on the command line",
    ],
    [
      "a field of cli.file",
      { pin },
      { file: ["pin"], secret: ["pin"] },
      "cli.secret 'pin' is also in cli.file; list it only in cli.secret",
    ],
    [
      "a field with an alias",
      { pin },
      { alias: { pin: "p" }, secret: ["pin"] },
      "alias 'p' of 'pin' names a field of cli.secret, which takes no value on the command line",
    ],
    [
      "a key that is not there",
      { pin },
      { secret: ["pan"] },
      "cli.secret 'pan' is not an input key",
    ],
    ["a key twice", { pin }, { secret: ["pin", "pin"] }, "cli.secret 'pin' is listed twice"],
    [
      "a file form that another field has",
      { pin, pinFile: z.string() },
      { secret: ["pin"] },
      "input keys 'pinFile' and 'pin' both bind to --pin-file",
    ],
  ])("rejects %s", (_, input, cli, message) => {
    expect(() => define(input, cli)).toThrow(`defineCommand: ${message}`);
  });
});
