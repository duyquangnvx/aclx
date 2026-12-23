import { collection, defineCommand, fail, type InvalidInput, t } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const update = {
  description: "Change an episode",
  input: {
    episode: z.string(),
    title: z.string().optional(),
    steps: z.array(z.object({ name: z.string() })).optional(),
    cover: t.image().optional(),
  },
  output: z.object({ done: z.boolean() }),
} as const;

const list = {
  description: "List episodes",
  input: { status: z.string().optional() },
  execution: { effect: "read" },
} as const;

const episodes = z.object({ id: z.string() });

const issue = { path: ["title"], message: "Expected a change" } as const;

function refused(message: string): InvalidInput<"title"> {
  return fail("INVALID_INPUT", { issues: [{ path: ["title"], message }] });
}

describe("fail('INVALID_INPUT')", () => {
  test("takes at least one issue, each about one path or --cursor", () => {
    expect(fail).type.toBeCallableWith("INVALID_INPUT", { issues: [issue] });
    expect(fail).type.toBeCallableWith("INVALID_INPUT", {
      issues: [issue, { flag: "cursor", message: "Expected a nextCursor" }],
    });
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT");
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT", {});
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT", { issues: [] });
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT", {
      issues: [{ path: [], message: "Expected a change" }],
    });
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT", { issues: [{ path: ["title"] }] });
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT", {
      issues: [{ flag: "limit", message: "Too many" }],
    });
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT", {
      issues: [{ ...issue, flag: "cursor" }],
    });
  });

  test("refuses an outcome, a strategy, a message and a command", () => {
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT", {
      issues: [issue],
      outcome: "applied",
    });
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT", {
      issues: [issue],
      strategy: "retry",
    });
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT", { issues: [issue], message: "Bad" });
    expect(fail).type.not.toBeCallableWith("INVALID_INPUT", { issues: [issue], command: "x" });
  });
});

describe("a handler returns fail('INVALID_INPUT') without declaring it", () => {
  test("whatever the Execution", () => {
    defineCommand({
      ...update,
      execution: { effect: "write", idempotency: "natural" },
      run: ({ input }) => {
        if (input.title === undefined) {
          return fail("INVALID_INPUT", { issues: [{ path: ["title"], message: "Give one" }] });
        }
        return { done: true };
      },
    });
    defineCommand({
      ...update,
      execution: { effect: "destructive", idempotency: "none" },
      errors: ["NOT_FOUND"],
      run: async ({ input }) => {
        if (input.episode === "") return fail("NOT_FOUND");
        if (input.title === undefined) {
          return fail("INVALID_INPUT", {
            issues: [
              { path: ["steps", 0, "name"], message: "Expected a new name" },
              { path: ["cover"], message: "Expected a square image" },
            ],
          });
        }
        return { done: true };
      },
    });
    defineCommand({
      ...update,
      execution: { effect: "read" },
      run: async ({ input }) =>
        input.title === undefined
          ? fail("INVALID_INPUT", { issues: [{ path: ["title"], message: "Give one" }] })
          : { done: true },
    });
  });

  test("through a helper that names its type", () => {
    defineCommand({
      ...update,
      execution: { effect: "read" },
      run: () => refused("Give one"),
    });
  });

  test("with a type that says which fields and flags it is about", () => {
    expect(fail("INVALID_INPUT", { issues: [issue] })).type.toBe<InvalidInput<"title">>();
    expect(
      fail("INVALID_INPUT", {
        issues: [issue, { path: ["steps", 0], message: "Bad" }, { flag: "cursor", message: "Bad" }],
      }),
    ).type.toBe<InvalidInput<"title" | "steps", "cursor">>();
  });

  test("with a path that starts at a field of its input", () => {
    expect(
      defineCommand({
        ...update,
        execution: { effect: "write", idempotency: "natural" },
        run: ({ input }) =>
          input.title === undefined
            ? fail("INVALID_INPUT", { issues: [{ path: ["titel"], message: "Give one" }] })
            : { done: true },
      }),
    ).type.toRaiseError(/"titel"/);
    expect(
      defineCommand({
        description: "Check",
        output: update.output,
        execution: { effect: "read" },
        run: () => fail("INVALID_INPUT", { issues: [{ path: ["any"], message: "Give one" }] }),
      }),
    ).type.toRaiseError(/"any"/);
  });
});

describe("an issue about --cursor", () => {
  test("is only for a paginated Collection", () => {
    defineCommand({
      ...list,
      output: collection(episodes, { pagination: { defaultLimit: 1, maxLimit: 2 } }),
      run: async ({ paging }) =>
        fail("INVALID_INPUT", {
          issues: [{ flag: "cursor", message: `Expected a nextCursor, got ${paging.cursor}` }],
        }),
    });
    expect(
      defineCommand({
        ...list,
        output: collection(episodes),
        run: () => fail("INVALID_INPUT", { issues: [{ flag: "cursor", message: "Bad" }] }),
      }),
    ).type.toRaiseError(/"cursor"/);
    expect(
      defineCommand({
        ...list,
        output: episodes,
        run: () => fail("INVALID_INPUT", { issues: [{ flag: "cursor", message: "Bad" }] }),
      }),
    ).type.toRaiseError(/"cursor"/);
  });
});

describe("a plan", () => {
  const post = {
    ...update,
    execution: { effect: "write", idempotency: "none" },
    planOutput: z.object({ title: z.string() }),
    run: () => ({ done: true }),
  } as const;

  test("returns fail('INVALID_INPUT') as run does", () => {
    defineCommand({
      ...post,
      plan: ({ input }) => {
        if (input.title === undefined) {
          return fail("INVALID_INPUT", { issues: [{ path: ["title"], message: "Give one" }] });
        }
        return { title: input.title };
      },
    });
    expect(
      defineCommand({
        ...post,
        plan: async ({ input }) =>
          input.title === undefined
            ? fail("INVALID_INPUT", { issues: [{ path: ["titel"], message: "Give one" }] })
            : { title: input.title },
      }),
    ).type.toRaiseError(/"titel"/);
  });
});
