import {
  collection,
  content,
  defineCli,
  defineCommand,
  defineGroup,
  type ErrorCode,
  fail,
  type FileRef,
  page,
  t,
} from "@aclx/core";
import {
  assertFail,
  assertOk,
  type CommandResult,
  type RunResult,
  testCli,
} from "@aclx/core/testing";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const close = defineCommand({
  description: "Close an issue",
  input: { id: z.string(), reason: z.enum(["done", "dup"]).optional(), count: z.coerce.number() },
  output: z.object({ id: z.string(), closed: z.boolean() }),
  execution: { effect: "write", idempotency: "natural" },
  errors: ["NOT_FOUND", "CONFLICT"],
  cli: { positional: ["id"] },
  run: ({ input }) => (input.id === "x" ? fail("NOT_FOUND") : { id: input.id, closed: true }),
});

const summary = defineCommand({
  description: "Summarise",
  input: { detail: z.boolean().optional(), level: z.number().default(1) },
  output: z.object({ text: z.string() }),
  execution: { effect: "read" },
  run: () => ({ text: "fine" }),
});

const version = defineCommand({
  description: "Take no input",
  output: z.string(),
  execution: { effect: "read" },
  run: () => "1",
});

const report = defineCommand({
  description: "Write a report",
  output: z.object({ title: z.string(), file: t.file(), extra: t.file().optional() }),
  execution: { effect: "read" },
  run: () => ({ title: "r", file: content.bytes(new Uint8Array()) }),
});

const issues = defineCommand({
  description: "List issues",
  output: collection(z.object({ id: z.number(), title: z.string() })),
  execution: { effect: "read" },
  run: () => page([{ id: 1, title: "First" }]),
});

const cli = defineCli({
  name: "demo",
  commands: {
    close: async () => ({ default: close }),
    summary: async () => ({ default: summary }),
    version: async () => ({ default: version }),
    report: async () => ({ default: report }),
    issue: defineGroup({
      description: "Work with issues",
      commands: {
        reopen: async () => ({ default: close }),
        label: defineGroup({
          description: "Labels",
          commands: { add: async () => ({ default: version }) },
        }),
      },
    }),
    issues: async () => ({ default: issues }),
  },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
  }
}

const client = testCli(cli);

type FrameworkCode =
  | "INVALID_INPUT"
  | "CONFIRMATION_REQUIRED"
  | "OUTPUT_LIMIT_EXCEEDED"
  | "INTERNAL"
  | "ARTIFACT_WRITE_FAILED";

describe("a typed run", () => {
  test("takes a Command path of the registered CLI", () => {
    expect(client.run).type.toBeCallableWith("close", { id: "1", count: 1 });
    expect(client.run).type.not.toBeCallableWith("open", { id: "1" });
  });

  test("takes a leaf's space-separated Command path through groups, never a group's", () => {
    expect(client.run).type.toBeCallableWith("issue reopen", { id: "1", count: 1 });
    expect(client.run).type.toBeCallableWith("issue label add");
    expect(client.run).type.not.toBeCallableWith("issue");
    expect(client.run).type.not.toBeCallableWith("issue label");
    expect(client.run).type.not.toBeCallableWith("reopen", { id: "1", count: 1 });
  });

  test("takes the Input document's wire type", () => {
    expect(client.run).type.toBeCallableWith("close", { id: "1", count: "2", reason: "dup" });
    expect(client.run).type.not.toBeCallableWith("close", { id: 1, count: 1 });
    expect(client.run).type.not.toBeCallableWith("close", { id: "1", count: 1, bogus: true });
    expect(client.run).type.not.toBeCallableWith("close", { id: "1", count: 1, reason: "wontfix" });
  });

  test("makes the input optional only when no field is required", () => {
    expect(client.run).type.not.toBeCallableWith("close");
    expect(client.run).type.not.toBeCallableWith("close", { count: 1 });
    expect(client.run).type.toBeCallableWith("summary");
    expect(client.run).type.toBeCallableWith("summary", { level: 2 });
    expect(client.run).type.toBeCallableWith("version");
    expect(client.run).type.toBeCallableWith("version", {}, { now: 0, env: { HOME: "/h" } });
  });

  test("types the Envelope by the command, never null", async () => {
    const result = await client.run("close", { id: "1", count: 1 });

    expect(result).type.toBe<CommandResult<"close">>();
    if (result.envelope.ok) {
      expect(result.envelope.data).type.toBe<{ id: string; closed: boolean }>();
    } else {
      expect(result.envelope.error.code).type.toBe<"NOT_FOUND" | "CONFLICT" | FrameworkCode>();
    }
  });

  test("narrows the error by its code", async () => {
    const { envelope } = await client.run("summary");
    if (!envelope.ok && envelope.error.code === "INVALID_INPUT") {
      expect(envelope.error.issues[0]?.kind).type.toBeAssignableTo<string | undefined>();
    }
    if (!envelope.ok) {
      expect(envelope.error.code).type.toBe<FrameworkCode>();
    }
  });

  test("types a Resource type in data as its File reference", async () => {
    const result = await client.run("report");
    assertOk(result);

    expect(result.envelope.data).type.toBe<{
      title: string;
      file: FileRef;
      extra?: FileRef | undefined;
    }>();
  });
});

describe("a typed run of a Collection", () => {
  test("types data as the items and meta with the Collection's fields", async () => {
    const result = await client.run("issues");
    assertOk(result);

    expect(result.envelope.data).type.toBe<{ id: number; title: string }[]>();
    expect(result.envelope.meta.count).type.toBe<number>();
    expect(result.envelope.meta.nextCursor).type.toBe<string | null>();
    expect(result.envelope.meta.total).type.toBe<number | undefined>();
    expect(result.envelope.meta.fields).type.toBe<readonly string[]>();
  });

  test("leaves the Collection's fields out of meta elsewhere", async () => {
    const result = await client.run("version");
    assertOk(result);

    expect(result.envelope.meta).type.not.toHaveProperty("count");
  });
});

describe("an argv run", () => {
  test("takes any argv and gives the untyped result", async () => {
    expect(await client.run(["close", "1"])).type.toBe<RunResult>();
  });
});

describe("assertOk and assertFail", () => {
  test("assertOk narrows to the success Envelope", async () => {
    const result = await client.run("close", { id: "1", count: 1 });
    assertOk(result);
    expect(result.envelope.data).type.toBe<{ id: string; closed: boolean }>();
  });

  test("assertFail narrows the error to the code", async () => {
    const result = await client.run("close", { id: "x", count: 1 });
    assertFail(result, "NOT_FOUND");
    expect(result.envelope.error.code).type.toBe<"NOT_FOUND">();
  });

  test("assertFail takes only a code the command can fail with", async () => {
    const result = await client.run("close", { id: "x", count: 1 });
    expect(assertFail).type.toBeCallableWith(result, "INVALID_INPUT");
    expect(assertFail).type.not.toBeCallableWith(result, "RATE_LIMITED");
  });

  test("work on an argv run's result over every code", async () => {
    const result = await client.run(["close"]);
    assertFail(result, "UNKNOWN_COMMAND");
    expect(result.envelope.error.code).type.toBe<"UNKNOWN_COMMAND">();
    expect<ErrorCode>().type.toBeAssignableFrom(result.envelope.error.code);
  });
});

describe("the client", () => {
  test("is async-disposable", () => {
    expect(client[Symbol.asyncDispose]).type.toBe<() => PromiseLike<void>>();
  });
});
