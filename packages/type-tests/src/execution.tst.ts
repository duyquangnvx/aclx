import {
  type Artifacts,
  defineCommand,
  type Dirs,
  type DryRun,
  type Envelope,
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
      plan: ({ idempotencyKey }) => {
        expect(idempotencyKey).type.toBe<IdempotencyKey | undefined>();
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
