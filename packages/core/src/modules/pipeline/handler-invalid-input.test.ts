import { z } from "zod";
import { describe, expect, test } from "vitest";

import { type Cli, collection, defineCommand, fail, page, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";

function cliWith(command: LoadedCommand): Cli {
  return {
    name: "fixture",
    commands: { cmd: async () => ({ input: command.input, default: command }) },
  };
}

async function runCommand(command: LoadedCommand, argv: readonly string[]) {
  return testCli(cliWith(command)).run(["cmd", ...argv]);
}

const done = z.object({ done: z.boolean() });

const update = defineCommand({
  description: "Change an episode",
  input: {
    episode: z.string(),
    title: z.string().optional(),
    coverArt: z.string().optional(),
  },
  output: done,
  execution: { effect: "write", idempotency: "natural" },
  cli: { positional: ["episode"] },
  run: ({ input }) => {
    if (input.episode === "me") {
      return fail("INVALID_INPUT", {
        issues: [
          { path: ["episode"], message: "Expected an ID, got a name" },
          { path: ["coverArt"], message: "Expected no cover for it" },
        ],
      });
    }
    if (input.title === undefined) {
      return fail("INVALID_INPUT", {
        issues: [{ path: ["title"], message: "Expected --title or --cover-art" }],
      });
    }
    return { done: true };
  },
});

describe("a handler that returns fail('INVALID_INPUT')", () => {
  test("fails as the framework does on input it refuses, with nothing applied", async () => {
    const result = await runCommand(update, ["e1"]);

    expect(result).toMatchObject({
      exitCode: 2,
      stdout: "",
      stderr: `{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid input for cmd","outcome":"not_applied","recovery":{"strategy":"correct_input"},"issues":[{"path":["title"],"kind":"invalid","message":"--title: Expected --title or --cover-art"}]},"meta":{"runId":"${RUN_ID}","durationMs":0,"warnings":[]}}\n`,
    });
  });

  test("names each field in its argv form", async () => {
    const result = await runCommand(update, ["me"]);

    expect(result.envelope).toMatchObject({
      error: {
        issues: [
          {
            path: ["episode"],
            kind: "invalid",
            message: "argument <episode>: Expected an ID, got a name",
          },
          { path: ["coverArt"], kind: "invalid", message: "--cover-art: Expected no cover for it" },
        ],
      },
    });
  });
});

const nested = {
  title: z.string().optional(),
  steps: z.array(z.object({ name: z.string(), wait: z.number().optional() })).optional(),
  place: z.union([z.string(), z.object({ city: z.string().transform(Number) })]).optional(),
  labels: z
    .record(z.string(), z.object({ color: z.string() }))
    .nullable()
    .optional(),
  size: z.tuple([z.number(), z.number()]).optional(),
  cover: t.image().optional(),
  extra: z.unknown().optional(),
  tree: z.lazy(() => Tree).optional(),
  buyer: z.object({ name: z.string() }).meta({ id: "shop/Buyer~1" }).optional(),
  seller: z
    .object({ name: z.string() })
    .meta({ $ref: "https://example.com/seller.json" })
    .optional(),
};

const Tree = z.object({
  get children() {
    return z.array(Tree);
  },
});

function reporting(path: readonly unknown[]): LoadedCommand {
  return {
    description: "Refuse",
    input: nested,
    output: done,
    execution: { effect: "write", idempotency: "natural" },
    errors: [],
    // @ts-expect-error -- a path of any kind is what these tests pass at runtime.
    run: () => fail("INVALID_INPUT", { issues: [{ path, message: "Expected better" }] }),
  };
}

describe("a path", () => {
  test.each([
    [["title"], "--title"],
    [["steps", 0, "name"], "--steps"],
    [["steps", 3, "wait"], "--steps"],
    [["place", "city"], "--place"],
    [["labels", "any", "color"], "--labels"],
    [["size", 1], "--size"],
    [["cover"], "--cover"],
    [["extra", "any", 0], "--extra"],
    [["tree", "children", 0, "children", 1], "--tree"],
    [["buyer", "name"], "--buyer"],
    [["seller"], "--seller"],
    [["seller", "name"], "--seller"],
  ])(
    "%j leads into the input, whether or not the caller gave a value there",
    async (path, name) => {
      const result = await runCommand(reporting(path), []);

      expect(result.envelope).toMatchObject({
        error: {
          code: "INVALID_INPUT",
          issues: [{ path, kind: "invalid", message: `${name}: Expected better` }],
        },
      });
    },
  );

  test.each([
    [["titel"]],
    [["title", "x"]],
    [["steps", "0"]],
    [["steps", -1]],
    [["steps", 0, "nmae"]],
    [["place", "town"]],
    [["labels", "any", "colour"]],
    [["size", 2]],
    [["cover", "path"]],
    [["tree", "children", 0, "name"]],
    [["buyer", "nmae"]],
    [["seller", "nmae"]],
    [["toString"]],
  ])("%j does not, so the failure is INTERNAL", async (path) => {
    const result = await runCommand(reporting(path), []);

    expect(result).toMatchObject({
      exitCode: 5,
      envelope: { error: { code: "INTERNAL", outcome: "unknown" } },
      thrown: new TypeError(
        `fail('INVALID_INPUT') expected a path into the command's input, or a flag whose value the caller gave to this call, got path ${JSON.stringify(path)}`,
      ),
    });
  });
});

describe("fail('INVALID_INPUT') throws", () => {
  const issue = { path: ["title"], message: "Expected better" };

  test.each([
    ["no argument", undefined],
    ["no issue", { issues: [] }],
    ["an empty path", { issues: [{ path: [], message: "Expected better" }] }],
    ["neither a path nor a flag", { issues: [{ message: "Expected better" }] }],
    ["both a path and a flag", { issues: [{ ...issue, flag: "cursor" }] }],
    ["a flag the framework judges itself", { issues: [{ flag: "limit", message: "Too many" }] }],
    ["no message", { issues: [{ path: ["title"] }] }],
    ["an outcome", { issues: [issue], outcome: "applied" }],
    ["a strategy", { issues: [issue], strategy: "retry" }],
    ["a message of its own", { issues: [issue], message: "Bad" }],
  ])("on %s", (_, problem) => {
    // @ts-expect-error -- an argument the type refuses is what this test passes at runtime.
    expect(() => fail("INVALID_INPUT", problem)).toThrow(
      /^fail\('INVALID_INPUT'\) expected only issues/u,
    );
  });
});

describe("an issue about --cursor", () => {
  const calls: (string | undefined)[] = [];
  const list = defineCommand({
    description: "List episodes",
    output: collection(z.object({ id: z.number() }), {
      pagination: { defaultLimit: 1, maxLimit: 1 },
    }),
    execution: { effect: "read" },
    run: ({ paging }) => {
      calls.push(paging.cursor);
      if (paging.cursor === undefined) return page([{ id: 1 }], { nextCursor: "expired" });
      return fail("INVALID_INPUT", {
        issues: [{ flag: "cursor", message: "Expected a nextCursor of this list" }],
      });
    },
  });

  test.each([[["--cursor", "junk"]], [["--cursor", "junk", "--all"]]])(
    "is worded as the framework words its own flags, on %j",
    async (argv) => {
      const result = await runCommand(list, argv);

      expect(result).toMatchObject({
        exitCode: 2,
        stdout: "",
        envelope: {
          error: {
            code: "INVALID_INPUT",
            message: "Invalid input for cmd",
            outcome: "not_applied",
            recovery: { strategy: "correct_input" },
            issues: [
              {
                path: [],
                kind: "invalid",
                message: "--cursor: Expected a nextCursor of this list",
              },
            ],
          },
        },
      });
    },
  );

  test("is INTERNAL when the refused cursor came from the page before, not from the caller", async () => {
    calls.length = 0;
    const result = await runCommand(list, ["--all"]);

    expect(calls).toEqual([undefined, "expired"]);
    expect(result).toMatchObject({
      exitCode: 5,
      envelope: {
        error: { code: "INTERNAL", outcome: "not_applied", recovery: { strategy: "none" } },
      },
      thrown: new TypeError(
        "fail('INVALID_INPUT') expected a path into the command's input, or a flag whose value the caller gave to this call, got flag 'cursor'",
      ),
    });
  });

  test("is INTERNAL on a command that takes no --cursor", async () => {
    const command: LoadedCommand = {
      description: "Read",
      output: done,
      execution: { effect: "read" },
      errors: [],
      run: () => fail("INVALID_INPUT", { issues: [{ flag: "cursor", message: "Bad" }] }),
    };

    expect((await runCommand(command, [])).envelope).toMatchObject({ error: { code: "INTERNAL" } });
  });
});

describe("a plan that returns fail('INVALID_INPUT')", () => {
  const ran: string[] = [];
  const post = defineCommand({
    description: "Post an episode",
    input: { title: z.string() },
    output: done,
    execution: { effect: "write", idempotency: "none" },
    planOutput: z.null(),
    plan: ({ input }) =>
      input.title === "taken"
        ? fail("INVALID_INPUT", { issues: [{ path: ["title"], message: "Expected a new title" }] })
        : null,
    run: () => {
      ran.push("run");
      return { done: true };
    },
  });

  test.each([[["--dry-run"]], [[]]])("ends the Run before run is called, on %j", async (argv) => {
    ran.length = 0;
    const result = await runCommand(post, ["--title", "taken", ...argv]);

    expect(result).toMatchObject({
      exitCode: 2,
      stdout: "",
      envelope: {
        error: {
          code: "INVALID_INPUT",
          outcome: "not_applied",
          recovery: { strategy: "correct_input" },
          issues: [{ path: ["title"], message: "--title: Expected a new title" }],
        },
      },
    });
    expect(ran).toEqual([]);
  });

  test("is INTERNAL with nothing applied when its path does not lead into the input", async () => {
    const command: LoadedCommand = {
      ...post,
      plan: () => fail("INVALID_INPUT", { issues: [{ path: ["titel"], message: "Bad" }] }),
    };

    expect((await runCommand(command, ["--title", "x"])).envelope).toMatchObject({
      error: { code: "INTERNAL", outcome: "not_applied" },
    });
  });
});

test("a Dependencies factory that returns fail('INVALID_INPUT') fails the Run as INTERNAL", async () => {
  const cli: Cli = {
    ...cliWith(update),
    deps: {
      load: async () => ({
        default: () => fail("INVALID_INPUT", { issues: [{ path: ["title"], message: "Bad" }] }),
      }),
    },
  };

  const result = await testCli(cli).run(["cmd", "e1"]);

  expect(result).toMatchObject({
    exitCode: 5,
    envelope: { error: { code: "INTERNAL", outcome: "not_started" } },
    thrown: new TypeError(
      "fail('INVALID_INPUT') in the Dependencies factory: only a handler or a plan gets the input it reports on",
    ),
  });
});
