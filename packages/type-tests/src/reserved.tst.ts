import { defineCli, defineCommand } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const base = {
  description: "Reserve",
  output: z.null(),
  execution: { effect: "read" },
  run: () => null,
} as const;

const command = defineCommand(base);
const load = async () => ({ input: command.input, default: command });

describe("an input key that binds to a Reserved name", () => {
  test("names the flag in the error", () => {
    expect(defineCommand({ ...base, input: { dryRun: z.boolean() } })).type.toRaiseError(
      "Input key 'dryRun' binds to --dry-run, a Reserved name",
    );
  });

  test("covers --timeout", () => {
    expect(defineCommand({ ...base, input: { timeout: z.string() } })).type.toRaiseError(
      "Input key 'timeout' binds to --timeout, a Reserved name",
    );
  });

  test("covers --profile, also on a CLI without Settings", () => {
    expect(defineCommand({ ...base, input: { profile: z.string() } })).type.toRaiseError(
      "Input key 'profile' binds to --profile, a Reserved name",
    );
  });

  test("covers the 'no-' prefix", () => {
    expect(defineCommand({ ...base, input: { noCache: z.boolean() } })).type.toRaiseError(
      "Input key 'noCache' binds to --no-cache, a Reserved name",
    );
  });

  test("covers a --<field>-file flag", () => {
    expect(
      defineCommand({ ...base, input: { no: z.string() }, cli: { file: ["no"] } }),
    ).type.toRaiseError("cli.file 'no' binds to --no-file, a Reserved name");
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      input: { body: z.string() },
      cli: { file: ["body"] },
    });
  });

  test("is allowed on a positional", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      input: { output: z.string() },
      cli: { positional: ["output"] },
    });
  });

  test("leaves the name of a feature the framework does not have", () => {
    expect(defineCommand).type.toBeCallableWith({ ...base, input: { quiet: z.string() } });
  });

  test("leaves names that only contain a Reserved name", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      input: { outputDir: z.string(), note: z.string(), yesterday: z.boolean() },
    });
  });
});

describe("an input key that starts with a capital", () => {
  test("names the rule in the error", () => {
    expect(defineCommand({ ...base, input: { Due: z.string() } })).type.toRaiseError(
      "Input key 'Due' must not start with a capital",
    );
  });
});

describe("the alias -h", () => {
  test("is reserved", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      input: { host: z.string() },
      cli: { alias: { host: "h" } },
    });
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      input: { host: z.string() },
      cli: { alias: { host: "H" } },
    });
  });
});

describe("command names", () => {
  test("accept lower-case kebab", () => {
    expect(defineCli).type.toBeCallableWith({
      name: "fixture",
      commands: { list: load, "sync-all": load, v2: load },
    });
  });

  test("reject any other name, naming it", () => {
    expect(defineCli({ name: "fixture", commands: { syncAll: load } })).type.toRaiseError(
      "Command name 'syncAll' must be lower-case kebab",
    );
    expect(defineCli).type.not.toBeCallableWith({ name: "fixture", commands: { sync_all: load } });
    expect(defineCli).type.not.toBeCallableWith({ name: "fixture", commands: { "sync-": load } });
    expect(defineCli).type.not.toBeCallableWith({ name: "fixture", commands: { "2fa": load } });
  });

  test("reject the reserved root group 'self'", () => {
    expect(defineCli({ name: "fixture", commands: { self: load } })).type.toRaiseError(
      "Command name 'self' is reserved for the framework's commands",
    );
  });
});
