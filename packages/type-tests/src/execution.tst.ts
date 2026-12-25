import {
  type Artifacts,
  defineCommand,
  type Dirs,
  type DryRun,
  type Envelope,
  fail,
  type IdempotencyKey,
} from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const output = z.object({ done: z.boolean() });

const command = {
  description: "Act",
  output,
  run: () => ({ done: true }),
};

describe("execution", () => {
  test("takes the legal combinations as inline literals", () => {
    expect(defineCommand).type.toBeCallableWith({ ...command, execution: { effect: "read" } });
    expect(defineCommand).type.toBeCallableWith({
      ...command,
      execution: { effect: "write", idempotency: "keyed" },
    });
    expect(defineCommand).type.toBeCallableWith({
      ...command,
      execution: { effect: "destructive", idempotency: "none", confirm: false },
    });
    expect(
      defineCommand({ ...command, execution: { effect: "write", idempotency: "natural" } })
        .execution,
    ).type.toBe<{ readonly effect: "write"; readonly idempotency: "natural" }>();
  });

  test("rejects an idempotency or confirm on a read command", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...command,
      execution: { effect: "read", idempotency: "natural" },
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...command,
      execution: { effect: "read", confirm: true },
    });
  });

  test("requires an idempotency on write and destructive commands", () => {
    expect(defineCommand).type.not.toBeCallableWith({ ...command, execution: { effect: "write" } });
    expect(defineCommand).type.not.toBeCallableWith({
      ...command,
      execution: { effect: "destructive" },
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...command,
      execution: { effect: "write", idempotency: "always" },
    });
  });

  test("gives a confirm function the parsed input", () => {
    defineCommand({
      ...command,
      input: { force: z.boolean().default(false) },
      execution: {
        effect: "destructive",
        idempotency: "natural",
        confirm: (input) => {
          expect(input).type.toBe<{ force: boolean }>();
          return input.force;
        },
      },
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...command,
      input: { force: z.boolean() },
      execution: { effect: "destructive", idempotency: "natural", confirm: () => "yes" },
    });
  });
});

describe("plan", () => {
  const steps = z.object({ steps: z.number() });

  test("is allowed only on write and destructive commands", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...command,
      execution: { effect: "write", idempotency: "none" },
      planOutput: steps,
      plan: () => ({ steps: 1 }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...command,
      execution: { effect: "read" },
      planOutput: steps,
      plan: () => ({ steps: 1 }),
    });
  });

  test("needs planOutput, and planOutput needs plan", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...command,
      execution: { effect: "write", idempotency: "none" },
      plan: () => ({ steps: 1 }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      ...command,
      execution: { effect: "write", idempotency: "none" },
      planOutput: steps,
    });
  });

  test("returns what planOutput accepts", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...command,
      execution: { effect: "write", idempotency: "none" },
      planOutput: steps,
      plan: () => ({ steps: "1" }),
    });
  });

  test("hands planOutput's parsed value to run as plan", () => {
    defineCommand({
      ...command,
      input: { name: z.string() },
      execution: { effect: "write", idempotency: "none" },
      planOutput: z.object({ create: z.array(z.string()), at: z.string().default("now") }),
      plan: async ({ input }) => ({ create: [input.name] }),
      run: ({ plan }) => {
        expect(plan).type.toBe<{ create: string[]; at: string }>();
        return { done: true };
      },
    });
  });
});

describe("a plan's returned failure", () => {
  const remove = {
    description: "Delete an episode",
    input: { id: z.string() },
    output,
    planOutput: z.object({ remove: z.string() }),
    run: () => ({ done: true }),
  };

  test("compiles beside a plan that reads its arguments, for every Effect and Idempotency", () => {
    const natural = { effect: "write", idempotency: "natural" } as const;
    const keyed = { effect: "write", idempotency: "keyed" } as const;
    const none = { effect: "destructive", idempotency: "none" } as const;
    defineCommand({
      ...remove,
      execution: natural,
      errors: ["NOT_FOUND"],
      plan: ({ input }) => {
        if (input.id === "") return fail("NOT_FOUND");
        return { remove: input.id };
      },
    });
    defineCommand({
      ...remove,
      execution: keyed,
      errors: ["NOT_FOUND"],
      plan: ({ input }) => {
        if (input.id === "") return fail("NOT_FOUND");
        return { remove: input.id };
      },
    });
    defineCommand({
      ...remove,
      execution: keyed,
      errors: ["NOT_FOUND"],
      plan: async ({ input }) => {
        if (input.id === "") return fail("NOT_FOUND");
        return { remove: input.id };
      },
    });
    defineCommand({
      ...remove,
      execution: none,
      errors: ["NOT_FOUND"],
      plan: ({ input }) => {
        if (input.id === "") return fail("NOT_FOUND");
        return { remove: input.id };
      },
    });
    defineCommand({
      ...remove,
      execution: none,
      errors: ["NOT_FOUND"],
      plan: async ({ input }) => (input.id === "" ? fail("NOT_FOUND") : { remove: input.id }),
    });
  });

  test("takes details, message, strategy and the outcome not_applied", () => {
    defineCommand({
      ...remove,
      execution: { effect: "destructive", idempotency: "none" },
      errors: ["NOT_FOUND", "UNAVAILABLE"],
      plan: async ({ input }) => {
        if (input.id === "") return fail("NOT_FOUND", { message: "No episode" });
        if (input.id === "1") return fail("NOT_FOUND", { outcome: "not_applied" });
        if (input.id === "2") {
          return fail("UNAVAILABLE", { cause: "network", strategy: "retry", message: "Down" });
        }
        if (input.id === "3") return fail("UNAVAILABLE", { cause: "timeout" });
        return { remove: input.id };
      },
    });
  });

  test("hands run only the plan", () => {
    defineCommand({
      ...remove,
      execution: { effect: "write", idempotency: "keyed" },
      errors: ["NOT_FOUND"],
      plan: ({ input }) => (input.id === "" ? fail("NOT_FOUND") : { remove: input.id }),
      run: ({ plan }) => {
        expect(plan).type.toBe<{ remove: string }>();
        return { done: true };
      },
    });
  });

  test("allows no outcome but not_applied, whatever the Idempotency", () => {
    expect(
      defineCommand({
        ...remove,
        execution: { effect: "write", idempotency: "natural" },
        errors: ["CONFLICT"],
        plan: ({ input }) =>
          input.id === "" ? fail("CONFLICT", { outcome: "applied" }) : { remove: input.id },
      }),
    ).type.toRaiseError(/"applied"/);
    expect(
      defineCommand({
        ...remove,
        execution: { effect: "destructive", idempotency: "none" },
        errors: ["UNAVAILABLE"],
        plan: async ({ input }) =>
          input.id === ""
            ? fail("UNAVAILABLE", { cause: "timeout", outcome: "unknown" })
            : { remove: input.id },
      }),
    ).type.toRaiseError(/"unknown"/);
  });

  test("must use a declared code", () => {
    expect(
      defineCommand({
        ...remove,
        execution: { effect: "write", idempotency: "keyed" },
        errors: ["NOT_FOUND"],
        plan: ({ input }) => (input.id === "" ? fail("CONFLICT") : { remove: input.id }),
      }),
    ).type.toRaiseError(/"CONFLICT"/);
    expect(
      defineCommand({
        ...remove,
        execution: { effect: "write", idempotency: "keyed" },
        plan: () => fail("NOT_FOUND"),
      }),
    ).type.toRaiseError(/"NOT_FOUND"/);
  });
});

describe("the handler's keys", () => {
  test("hold no plan without a plan and no idempotencyKey unless keyed", () => {
    defineCommand({
      ...command,
      execution: { effect: "write", idempotency: "natural" },
      run: (args) => {
        expect(args).type.toBe<{
          readonly input: Record<string, never>;
          readonly artifacts: Artifacts;
          readonly warn: (message: string) => void;
          readonly dirs: Dirs;
          readonly signal: AbortSignal;
        }>();
        return { done: true };
      },
    });
  });

  test("hold the Idempotency key on a keyed command, in run and in plan", () => {
    defineCommand({
      ...command,
      execution: { effect: "write", idempotency: "keyed" },
      planOutput: z.null(),
      plan: ({ idempotencyKey, signal }) => {
        expect(idempotencyKey).type.toBe<IdempotencyKey | undefined>();
        expect(signal).type.toBe<AbortSignal>();
        return null;
      },
      run: ({ idempotencyKey, plan }) => {
        expect(idempotencyKey).type.toBe<IdempotencyKey | undefined>();
        expect(plan).type.toBe<null>();
        return { done: true };
      },
    });
  });

  test("brand the key so a plain string is not one", () => {
    expect<IdempotencyKey>().type.toBeAssignableTo<string>();
    expect<string>().type.not.toBeAssignableTo<IdempotencyKey>();
  });
});

describe("the dry-run Envelope", () => {
  test("carries plan instead of data", () => {
    expect<DryRun<{ steps: number }>>().type.toBeAssignableTo<
      Envelope<unknown, { steps: number }>
    >();
    expect<{
      ok: true;
      plan: 1;
      data: 1;
      meta: DryRun["meta"];
    }>().type.not.toBeAssignableTo<Envelope>();
  });
});
