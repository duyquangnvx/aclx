import {
  collection,
  content,
  defineCli,
  defineCommand,
  defineGroup,
  type ErrorCode,
  fail,
  type FileRef,
  type ImageRef,
  page,
  t,
} from "@aclx/core";
import {
  assertFail,
  assertOk,
  type CommandResult,
  type RunFlags,
  type RunOptions,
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

const cover = defineCommand({
  description: "Render a cover",
  output: z.object({ cover: t.image({ format: ["png", "jpeg"] }) }),
  execution: { effect: "read" },
  run: () => ({ cover: new Uint8Array() }),
});

const clean = defineCommand({
  description: "Remove old files",
  input: { older: z.number() },
  output: z.object({ removed: z.number() }),
  execution: { effect: "destructive", idempotency: "natural" },
  errors: ["NOT_FOUND"],
  planOutput: z.object({ remove: z.array(z.string()) }),
  plan: ({ input }) => (input.older < 0 ? fail("NOT_FOUND") : { remove: ["a"] }),
  run: ({ plan }) => ({ removed: plan.remove.length }),
});

const pay = defineCommand({
  description: "Pay",
  output: z.object({ paid: z.boolean() }),
  execution: { effect: "write", idempotency: "keyed" },
  run: () => ({ paid: true }),
});

const exported = defineCommand({
  description: "Export",
  output: t.file(),
  execution: { effect: "read" },
  run: () => content.bytes(new Uint8Array()),
});

const issues = defineCommand({
  description: "List issues",
  output: collection(z.object({ id: z.number(), title: z.string() })),
  execution: { effect: "read" },
  run: () => page([{ id: 1, title: "First" }]),
});

const events = defineCommand({
  description: "List events",
  output: collection(z.object({ id: z.number() }), {
    pagination: { defaultLimit: 10, maxLimit: 100 },
  }),
  execution: { effect: "read" },
  run: () => page([{ id: 1 }]),
});

const cli = defineCli({
  name: "demo",
  commands: {
    clean: async () => ({ input: clean.input, default: clean }),
    pay: async () => ({ input: pay.input, default: pay }),
    export: async () => ({ input: exported.input, default: exported }),
    close: async () => ({ input: close.input, default: close }),
    summary: async () => ({ input: summary.input, default: summary }),
    version: async () => ({ input: version.input, default: version }),
    report: async () => ({ input: report.input, default: report }),
    cover: async () => ({ input: cover.input, default: cover }),
    issues: async () => ({ input: issues.input, default: issues }),
    events: async () => ({ input: events.input, default: events }),
    issue: defineGroup({
      description: "Work with issues",
      commands: {
        reopen: async () => ({ input: close.input, default: close }),
        label: defineGroup({
          description: "Labels",
          commands: { add: async () => ({ input: version.input, default: version }) },
        }),
      },
    }),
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
  | "DEADLINE_EXCEEDED"
  | "CANCELLED"
  | "STDOUT_CLOSED"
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

  test("lets a test send SIGINT and SIGTERM, and no other signal", () => {
    expect<Parameters<NonNullable<RunOptions["interrupts"]>>[0]>().type.toBe<
      (signal: "SIGINT" | "SIGTERM") => void
    >();
    expect(client.run).type.toBeCallableWith("version", {}, { interrupts: () => {} });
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
      expect(envelope.error.issues[0]?.path).type.toBe<readonly (string | number)[] | undefined>();
      expect(envelope.error.issues[0]?.message).type.toBe<string | undefined>();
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

  test("types an image in data with the media types of its list of formats", async () => {
    const result = await client.run("cover");
    assertOk(result);

    expect(result.envelope.data).type.toBe<{ cover: ImageRef<"image/png" | "image/jpeg"> }>();
  });
});

describe("a typed run's flags", () => {
  test("take yes on every command", () => {
    expect(client.run).type.toBeCallableWith("summary", {}, { flags: { yes: true } });
    expect(client.run).type.toBeCallableWith(
      "close",
      { id: "1", count: 1 },
      { flags: { yes: false } },
    );
  });

  test("take no profile on a CLI without Settings", () => {
    expect(client.run).type.not.toBeCallableWith("summary", {}, { flags: { profile: "live" } });
  });

  test("take timeout on every command", () => {
    expect(client.run).type.toBeCallableWith("summary", {}, { flags: { timeout: "30s" } });
    expect(client.run).type.not.toBeCallableWith("summary", {}, { flags: { timeout: 30 } });
  });

  test("take dryRun only on a command with a plan", () => {
    expect(client.run).type.toBeCallableWith("clean", { older: 1 }, { flags: { dryRun: true } });
    expect(client.run).type.not.toBeCallableWith(
      "close",
      { id: "1", count: 1 },
      { flags: { dryRun: true } },
    );
  });

  test("take idempotencyKey only on a keyed command", () => {
    expect(client.run).type.toBeCallableWith("pay", {}, { flags: { idempotencyKey: "k-1" } });
    expect(client.run).type.not.toBeCallableWith(
      "clean",
      { older: 1 },
      { flags: { idempotencyKey: "k-1" } },
    );
  });

  test("take output only when the output is one Resource type", () => {
    expect(client.run).type.toBeCallableWith("export", {}, { flags: { output: "out.bin" } });
    expect(client.run).type.not.toBeCallableWith("summary", {}, { flags: { output: "out.bin" } });
  });

  test("reject a flag the command does not offer, beside one it does", () => {
    expect(client.run).type.not.toBeCallableWith("summary", {}, { flags: { bogus: true } });
    expect(client.run).type.not.toBeCallableWith(
      "summary",
      {},
      { flags: { yes: true, debug: true } },
    );
    expect(client.run).type.not.toBeCallableWith("summary", {}, { flags: { yes: "y" } });
  });

  test("are typed per command", () => {
    expect<RunFlags<"clean">>().type.toBe<{
      readonly yes?: boolean;
      readonly timeout?: string;
      readonly profile?: never;
      readonly dryRun?: boolean;
      readonly idempotencyKey?: never;
      readonly output?: never;
      readonly fields?: never;
      readonly limit?: never;
      readonly cursor?: never;
      readonly all?: never;
    }>();
  });

  test("take fields of the item only on a Collection", () => {
    expect(client.run).type.toBeCallableWith("issues", {}, { flags: { fields: ["id", "title"] } });
    expect(client.run).type.not.toBeCallableWith("issues", {}, { flags: { fields: ["titel"] } });
    expect(client.run).type.not.toBeCallableWith("summary", {}, { flags: { fields: ["text"] } });
  });

  test("take limit, cursor and all only on a paginated Collection", () => {
    expect(client.run).type.toBeCallableWith(
      "events",
      {},
      { flags: { limit: 5, cursor: "c", all: true } },
    );
    expect(client.run).type.not.toBeCallableWith("issues", {}, { flags: { limit: 5 } });
    expect(client.run).type.not.toBeCallableWith("issues", {}, { flags: { cursor: "c" } });
    expect(client.run).type.not.toBeCallableWith("issues", {}, { flags: { all: true } });
  });

  test("take output on a Collection", () => {
    expect(client.run).type.toBeCallableWith("issues", {}, { flags: { output: "issues.jsonl" } });
  });

  test("with dryRun: true type the Envelope as the plan", async () => {
    const result = await client.run("clean", { older: 1 }, { flags: { dryRun: true } });

    expect(result).type.toBe<CommandResult<"clean", true>>();
    assertOk(result);
    expect(result.envelope.plan).type.toBe<{ remove: string[] }>();
  });

  test("with dryRun: true type the failure by the codes the command declares", async () => {
    const result = await client.run("clean", { older: -1 }, { flags: { dryRun: true } });

    expect(assertFail).type.not.toBeCallableWith(result, "CONFLICT");
    assertFail(result, "NOT_FOUND");
    expect(result.envelope.error.code).type.toBe<"NOT_FOUND">();
  });

  test("without dryRun type the Envelope as data", async () => {
    const result = await client.run("clean", { older: 1 }, { flags: { yes: true } });

    expect(result).type.toBe<CommandResult<"clean">>();
    assertOk(result);
    expect(result.envelope.data).type.toBe<{ removed: number }>();
  });

  test("with a dryRun only known as boolean type the Envelope as either", async () => {
    const dryRun: boolean = Math.random() > 0.5;
    const result = await client.run("clean", { older: 1 }, { flags: { dryRun } });
    assertOk(result);

    expect(result.envelope.plan).type.toBe<{ remove: string[] } | undefined>();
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
