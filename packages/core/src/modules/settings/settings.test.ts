import { join } from "node:path";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { type Cli, defineCli, type HostView, t } from "../../index.ts";
import { testCli } from "../../testing.ts";
import type { LoadedCommand } from "../definition/define.ts";

type Shape = NonNullable<Cli["settings"]>;

const show: LoadedCommand = {
  description: "Show what the factory got",
  output: z.record(z.string(), z.unknown()),
  execution: { effect: "read" },
  errors: [],
  run: ({ deps }) => deps,
};

function cliShowing(settings: Shape, command: LoadedCommand = show): Cli {
  return {
    name: "pod-yard",
    settings,
    commands: { cmd: async () => ({ input: command.input, default: command }) },
    deps: { load: async () => ({ default: ({ settings: values }: HostView<Shape>) => values }) },
  };
}

describe("a Setting", () => {
  test("is read from the variable that its key names", async () => {
    const cli = cliShowing({ timeoutMs: z.string() });

    const result = await testCli(cli, { env: { POD_YARD_TIMEOUT_MS: "soon" } }).run(["cmd"]);

    expect(result.envelope).toMatchObject({ ok: true, data: { timeoutMs: "soon" } });
  });

  test.each([
    { value: "a number", key: "limit2", schema: z.number(), text: "1.5", expected: 1.5 },
    { value: "true", key: "verify", schema: z.boolean(), text: "true", expected: true },
    { value: "false", key: "verify", schema: z.boolean(), text: "false", expected: false },
    { value: "digits for a string", key: "team", schema: z.string(), text: "007", expected: "007" },
    {
      value: "a choice",
      key: "region",
      schema: z.enum(["eu", "us"]).optional(),
      text: "eu",
      expected: "eu",
    },
    {
      value: "text whose schema has an id",
      key: "account",
      schema: z.string().meta({ id: "settings/Account" }),
      text: "a_1",
      expected: "a_1",
    },
    {
      value: "text whose metadata holds a $ref of the author's own",
      key: "account",
      schema: z.string().meta({ $ref: "https://example.com/account.json" }),
      text: "a_1",
      expected: "a_1",
    },
    {
      value: "what its schema makes of the text",
      key: "url",
      schema: z.url().transform((text) => new URL(text).host),
      text: "https://pods.example/a",
      expected: "pods.example",
    },
  ])("converts $value as a flag does", async ({ key, schema, text, expected }) => {
    const env = { [`POD_YARD_${key.toUpperCase()}`]: text };

    const result = await testCli(cliShowing({ [key]: schema }), { env }).run(["cmd"]);

    expect(result.envelope).toMatchObject({ ok: true, data: { [key]: expected } });
  });

  test.each([
    { state: "unset", env: {} },
    { state: "empty", env: { POD_YARD_TIMEOUT_MS: "", POD_YARD_TEAM: "" } },
  ])("has its default, or nothing, when its variable is $state", async ({ env }) => {
    const cli = cliShowing({ timeoutMs: z.number().default(25_000), team: z.string().optional() });

    const result = await testCli(cli, { env }).run(["cmd"]);

    expect(result.envelope).toMatchObject({ ok: true, data: { timeoutMs: 25_000 } });
    expect(result.envelope).not.toHaveProperty("data.team");
  });
});

const RUN_META = {
  runId: "019b76da-a800-7000-8000-000000000000",
  durationMs: 0,
  warnings: [],
  profile: null,
};

describe("a Setting that a Run cannot use", () => {
  const settings = {
    url: z.url().describe("The service's URL"),
    timeoutMs: z.number().int().min(1).default(25_000).describe("How long to wait"),
    team: z
      .string()
      .min(3, "Expected 3 letters or more")
      .regex(/^[a-z]+$/u, "Expected a to z"),
  };
  const good = {
    POD_YARD_URL: "https://pods.example",
    POD_YARD_TIMEOUT_MS: "10",
    POD_YARD_TEAM: "ops",
  };

  test.each([
    {
      problem: "is missing",
      env: { POD_YARD_URL: undefined },
      message: "POD_YARD_URL is not set (expected: The service's URL)",
    },
    {
      problem: "is missing and has no description",
      env: { POD_YARD_TEAM: "" },
      message: "POD_YARD_TEAM is not set (expected: a string)",
    },
    {
      problem: "has text of another type",
      env: { POD_YARD_TIMEOUT_MS: "soon" },
      message:
        "POD_YARD_TIMEOUT_MS is wrong: Expected a number, got 'soon' (expected: How long to wait)",
    },
    {
      problem: "fails its schema",
      env: { POD_YARD_URL: "pods.example" },
      message: "POD_YARD_URL is wrong: Invalid URL (expected: The service's URL)",
    },
    {
      problem: "fails its schema twice",
      env: { POD_YARD_TEAM: "Q" },
      message:
        "POD_YARD_TEAM is wrong: Expected 3 letters or more, Expected a to z (expected: a string)",
    },
    {
      problem: "is not the only one",
      env: { POD_YARD_URL: undefined, POD_YARD_TIMEOUT_MS: "soon" },
      message:
        "POD_YARD_URL is not set (expected: The service's URL); POD_YARD_TIMEOUT_MS is wrong: Expected a number, got 'soon' (expected: How long to wait)",
    },
  ])("because it $problem fails the Run before the factory", async ({ env, message }) => {
    let built = false;
    const variables = Object.fromEntries(
      Object.entries({ ...good, ...env }).flatMap(([name, value]) =>
        value === undefined ? [] : [[name, value]],
      ),
    );
    const cli = cliShowing(settings);
    const deps = (): object => {
      built = true;
      return {};
    };

    const result = await testCli(cli, { env: variables, deps }).run(["cmd"]);

    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "USER_ACTION_REQUIRED",
        message: `${message}. Ask the user to correct the environment, or to give the value to 'pod-yard self profile set <profile>' instead`,
        outcome: "not_started",
        recovery: { strategy: "manual" },
      },
      meta: RUN_META,
    });
    expect(result.exitCode).toBe(1);
    expect(built).toBe(false);
  });

  test("fails a dry run in the same way, and a CLI without Dependencies", async () => {
    const { deps: _deps, ...bare } = cliShowing(settings, {
      description: "Save",
      output: z.null(),
      execution: { effect: "write", idempotency: "none" },
      errors: [],
      planOutput: z.null(),
      plan: () => null,
      run: () => null,
    });

    const result = await testCli(bare).run(["cmd", "--dry-run"]);

    expect(result.envelope).toMatchObject({
      error: { code: "USER_ACTION_REQUIRED", outcome: "not_started" },
    });
  });

  test("is reported only once the input is valid and the command confirmed", async () => {
    const cli = cliShowing(settings, {
      description: "Remove",
      input: { id: z.string() },
      output: z.null(),
      execution: { effect: "destructive", idempotency: "natural" },
      errors: [],
      run: () => null,
    });

    const invalid = await testCli(cli).run(["cmd"]);
    const unconfirmed = await testCli(cli).run(["cmd", "--id", "1"]);
    const confirmed = await testCli(cli).run(["cmd", "--id", "1", "--yes"]);

    expect(invalid.envelope).toMatchObject({ error: { code: "INVALID_INPUT" } });
    expect(unconfirmed.envelope).toMatchObject({ error: { code: "CONFIRMATION_REQUIRED" } });
    expect(confirmed.envelope).toMatchObject({ error: { code: "USER_ACTION_REQUIRED" } });
  });

  test("is INTERNAL when its schema throws", async () => {
    const thrown = new Error("no region table");
    const cli = cliShowing({
      region: z.string().transform((): string => {
        throw thrown;
      }),
    });

    const result = await testCli(cli, { env: { POD_YARD_REGION: "eu" } }).run(["cmd"]);

    expect(result.envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_started" } });
    expect(result.thrown).toBe(thrown);
  });
});

describe("the variables of the Settings", () => {
  const wrong = { env: { POD_YARD_LIMIT: "many" } };
  const cli = cliShowing({ limit: z.number() });

  test.each([
    [["--help"]],
    [["cmd", "--help"]],
    [["cmd", "--schema"]],
    [["--context"]],
    [["self", "skills", "status"]],
  ])("may hold anything for %j", async (argv) => {
    const packageRoot = join(import.meta.dirname, "..", "discovery", "tests", "packages", "full");

    const result = await testCli(cli, { ...wrong, packageRoot }).run(argv);

    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
  });

  test("never fill an input field, and a handler does not get the Settings", async () => {
    const seen: string[][] = [];
    const command: LoadedCommand = {
      ...show,
      input: { url: z.string() },
      run: (args) => {
        seen.push(Object.keys(args));
        return args.input;
      },
    };
    const client = testCli(cliShowing({ url: z.string() }, command), {
      env: { POD_YARD_URL: "https://from.example" },
    });

    const missing = await client.run(["cmd"]);
    const given = await client.run(["cmd", "--url", "https://given.example"]);

    expect(missing.envelope).toMatchObject({
      error: { code: "INVALID_INPUT", issues: [{ path: ["url"], kind: "missing" }] },
    });
    expect(given.envelope).toMatchObject({ ok: true, data: { url: "https://given.example" } });
    expect(seen).toEqual([["input", "artifacts", "warn", "dirs", "signal", "deps"]]);
  });
});

describe("defineCli refuses a Setting", () => {
  const taken = "would be read from a variable the framework owns";

  test.each([
    { key: "token", schema: z.string(), because: taken },
    { key: "profile", schema: z.string(), because: taken },
    { key: "workspace", schema: z.string(), because: taken },
    { key: "configDir", schema: z.string(), because: taken },
    { key: "cacheDir", schema: z.string(), because: taken },
    { key: "timeout", schema: z.number(), because: "has the name of --timeout, a Reserved name" },
    { key: "dryRun", schema: z.boolean(), because: "has the name of --dry-run, a Reserved name" },
    { key: "noCache", schema: z.boolean(), because: "has the name of --no-cache, a Reserved name" },
    { key: "Url", schema: z.string(), because: "must not start with a capital" },
    {
      key: "baseURL",
      schema: z.string(),
      because: "must not have two capitals in a row, '_' or '-'",
    },
    {
      key: "base_url",
      schema: z.string(),
      because: "must not have two capitals in a row, '_' or '-'",
    },
    {
      key: "tags",
      schema: z.array(z.string()),
      because: "must be a string, a number or a boolean",
    },
    {
      key: "retry",
      schema: z.object({ times: z.number() }),
      because: "must be a string, a number or a boolean",
    },
    { key: "cert", schema: t.file(), because: "must be a string, a number or a boolean" },
  ])("named $key, with its reason", ({ key, schema, because }) => {
    const settings: Shape = { [key]: schema };

    expect(() => defineCli({ name: "x", commands: {}, settings })).toThrow(
      new TypeError(`defineCli() Setting '${key}' ${because}`),
    );
  });
});
