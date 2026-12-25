import { collection, defineCommand, fail, page, t } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const Issue = z.object({ state: z.enum(["open", "closed"]) });

const read = { description: "Report", execution: { effect: "read" } } as const;

const write = {
  description: "Report",
  output: z.null(),
  execution: { effect: "write", idempotency: "none" },
  run: () => null,
} as const;

describe("a literal a handler writes in place", () => {
  test("fits an enum, a literal and a tuple", () => {
    defineCommand({ ...read, output: Issue, run: () => ({ state: "open" }) });
    defineCommand({ ...read, output: Issue, run: async () => ({ state: "open" }) });
    defineCommand({
      ...read,
      output: z.object({ kind: z.literal("add"), step: z.literal(1), last: z.literal(true) }),
      run: () => ({ kind: "add", step: 1, last: true }),
    });
    defineCommand({
      ...read,
      output: z.object({ size: z.tuple([z.number(), z.number()]) }),
      run: () => ({ size: [1, 2] }),
    });
  });

  test("fits at any depth", () => {
    defineCommand({
      ...read,
      output: z.object({ issues: z.array(z.object({ last: Issue })) }),
      run: () => ({ issues: [{ last: { state: "open" } }, { last: { state: "closed" } }] }),
    });
  });

  test("fits when it is the whole output", () => {
    defineCommand({ ...read, output: z.enum(["open", "closed"]), run: () => "open" });
    defineCommand({ ...write, planOutput: z.enum(["all", "one"]), plan: () => "all" });
  });

  test("needs as const when it is the whole output of an async handler", () => {
    const output = z.enum(["open", "closed"]);
    defineCommand({ ...read, output, run: async () => "open" as const });
  });

  test("fits in a handler that reads its arguments or returns fail()", () => {
    defineCommand({
      ...read,
      input: { id: z.number() },
      output: Issue,
      errors: ["NOT_FOUND"],
      run: async ({ input }) => {
        if (input.id === 0) return fail("NOT_FOUND");
        if (input.id === 1) return { state: "closed" };
        return { state: "open" };
      },
    });
  });

  test("fits beside a Resource type", () => {
    defineCommand({
      ...read,
      output: z.object({ file: t.file(), state: z.enum(["open", "closed"]) }),
      run: () => ({ file: new Uint8Array(), state: "open" }),
    });
  });

  test("fits in the items of a Collection", () => {
    defineCommand({
      ...read,
      output: collection(Issue),
      run: () => page([{ state: "open" }]),
    });
  });

  test("fits in a plan", () => {
    defineCommand({ ...write, planOutput: Issue, plan: () => ({ state: "open" }) });
    defineCommand({ ...write, planOutput: Issue, plan: async () => ({ state: "open" }) });
    defineCommand({
      ...write,
      planOutput: Issue,
      plan: ({ warn }) => {
        warn("planned");
        return { state: "open" };
      },
    });
  });

  test("is a type error that lists the allowed values when it is none of them", () => {
    expect(
      defineCommand({ ...read, output: Issue, run: () => ({ state: "opne" }) }),
    ).type.toRaiseError(
      /^Type '"opne"' is not assignable to type '("open" \| "closed"|"closed" \| "open")'/,
    );
    expect(
      defineCommand({ ...write, planOutput: Issue, plan: () => ({ state: "opne" }) }),
    ).type.toRaiseError(
      /"opne"' is not assignable to type '("open" \| "closed"|"closed" \| "open")'/,
    );
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output: collection(Issue),
      run: () => page([{ state: "opne" }]),
    });
  });
});

describe("a plan without its planOutput", () => {
  test("is a type error", () => {
    expect(defineCommand).type.not.toBeCallableWith({ ...write, plan: () => ({ state: "open" }) });
    expect(defineCommand).type.not.toBeCallableWith({ ...write, plan: () => null });
    expect(defineCommand).type.not.toBeCallableWith({
      ...read,
      output: z.null(),
      run: () => null,
      plan: () => fail("INVALID_INPUT", { issues: [{ flag: "cursor", message: "no" }] }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...write,
      errors: ["NOT_FOUND"],
      plan: () => fail("NOT_FOUND"),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...write,
      plan: (): never => {
        throw new Error("no plan");
      },
    });
    // oxlint-disable-next-line typescript/no-unsafe-return -- A plan that returns any is the case under test.
    expect(defineCommand({ ...write, plan: () => JSON.parse("1") })).type.toRaiseError(
      "aclx: a plan needs a planOutput, on a command that is not read",
    );
  });
});
