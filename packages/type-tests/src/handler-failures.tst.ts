import { defineCommand, fail, type Suggestion } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

declare const suggestion: Suggestion;

const reading = {
  description: "Act",
  input: { id: z.string() },
  output: z.object({ id: z.string() }),
  errors: ["NOT_FOUND", "CONFLICT", "UNAVAILABLE"],
} as const;

describe("a handler that reads its arguments returns every form of fail()", () => {
  test("on a read command", () => {
    defineCommand({
      ...reading,
      execution: { effect: "read" },
      run: ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        return { id: input.id };
      },
    });
    defineCommand({
      ...reading,
      execution: { effect: "read" },
      run: async ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        return { id: input.id };
      },
    });
  });

  test("on a write command whose Idempotency is natural", () => {
    defineCommand({
      ...reading,
      execution: { effect: "write", idempotency: "natural" },
      run: ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9") return fail("CONFLICT", { outcome: "partial", strategy: "retry" });
        return { id: input.id };
      },
    });
    defineCommand({
      ...reading,
      execution: { effect: "write", idempotency: "natural" },
      run: async ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9") return fail("CONFLICT", { outcome: "partial", strategy: "retry" });
        return { id: input.id };
      },
    });
  });

  test("on a write command whose Idempotency is keyed", () => {
    defineCommand({
      ...reading,
      execution: { effect: "write", idempotency: "keyed" },
      run: ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9")
          return fail("CONFLICT", { outcome: "partial", strategy: "retry_same_key" });
        return { id: input.id };
      },
    });
    defineCommand({
      ...reading,
      execution: { effect: "write", idempotency: "keyed" },
      run: async ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9")
          return fail("CONFLICT", { outcome: "partial", strategy: "retry_same_key" });
        return { id: input.id };
      },
    });
  });

  test("on a write command whose Idempotency is none", () => {
    defineCommand({
      ...reading,
      execution: { effect: "write", idempotency: "none" },
      run: ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9")
          return fail("CONFLICT", { outcome: "partial", strategy: "reconcile" });
        return { id: input.id };
      },
    });
    defineCommand({
      ...reading,
      execution: { effect: "write", idempotency: "none" },
      run: async ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9")
          return fail("CONFLICT", { outcome: "partial", strategy: "reconcile" });
        return { id: input.id };
      },
    });
  });

  test("on a destructive command whose Idempotency is natural", () => {
    defineCommand({
      ...reading,
      execution: { effect: "destructive", idempotency: "natural" },
      run: ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9") return fail("CONFLICT", { outcome: "partial", strategy: "retry" });
        return { id: input.id };
      },
    });
    defineCommand({
      ...reading,
      execution: { effect: "destructive", idempotency: "natural" },
      run: async ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9") return fail("CONFLICT", { outcome: "partial", strategy: "retry" });
        return { id: input.id };
      },
    });
  });

  test("on a destructive command whose Idempotency is keyed", () => {
    defineCommand({
      ...reading,
      execution: { effect: "destructive", idempotency: "keyed" },
      run: ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9")
          return fail("CONFLICT", { outcome: "partial", strategy: "retry_same_key" });
        return { id: input.id };
      },
    });
    defineCommand({
      ...reading,
      execution: { effect: "destructive", idempotency: "keyed" },
      run: async ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9")
          return fail("CONFLICT", { outcome: "partial", strategy: "retry_same_key" });
        return { id: input.id };
      },
    });
  });

  test("on a destructive command whose Idempotency is none", () => {
    defineCommand({
      ...reading,
      execution: { effect: "destructive", idempotency: "none" },
      run: ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9")
          return fail("CONFLICT", { outcome: "partial", strategy: "reconcile" });
        return { id: input.id };
      },
    });
    defineCommand({
      ...reading,
      execution: { effect: "destructive", idempotency: "none" },
      run: async ({ input }) => {
        if (input.id === "1") return fail("NOT_FOUND");
        if (input.id === "2") return fail("CONFLICT", { message: "Taken" });
        if (input.id === "3") return fail("CONFLICT", { outcome: "not_applied" });
        if (input.id === "4") return fail("CONFLICT", { strategy: "retry" });
        if (input.id === "5") return fail("CONFLICT", { command: suggestion });
        if (input.id === "6") return fail("UNAVAILABLE", { cause: "network" });
        if (input.id === "7") return fail("UNAVAILABLE", { cause: "network", outcome: "unknown" });
        if (input.id === "8") return fail("CONFLICT", { outcome: "applied", command: suggestion });
        if (input.id === "9")
          return fail("CONFLICT", { outcome: "partial", strategy: "reconcile" });
        return { id: input.id };
      },
    });
  });
});

describe("a handler that reads its arguments", () => {
  test("returns fail() from a conditional expression", () => {
    defineCommand({
      ...reading,
      execution: { effect: "write", idempotency: "keyed" },
      run: ({ input }) => (input.id === "" ? fail("NOT_FOUND") : { id: input.id }),
    });
    defineCommand({
      ...reading,
      execution: { effect: "destructive", idempotency: "none" },
      run: async ({ input }) =>
        input.id === ""
          ? fail("UNAVAILABLE", { cause: "network", outcome: "unknown" })
          : input.id === "taken"
            ? fail("CONFLICT")
            : { id: input.id },
    });
  });

  test("returns fail() with an outcome chosen at run time", () => {
    defineCommand({
      ...reading,
      execution: { effect: "write", idempotency: "none" },
      run: ({ input }) =>
        fail("UNAVAILABLE", {
          cause: "timeout",
          outcome: input.id === "" ? "not_applied" : "unknown",
        }),
    });
  });

  test("returns fail() without destructuring them", () => {
    defineCommand({
      ...reading,
      execution: { effect: "write", idempotency: "none" },
      run: (args) => {
        if (args.input.id === "") return fail("NOT_FOUND");
        return { id: args.input.id };
      },
    });
    defineCommand({
      ...reading,
      execution: { effect: "destructive", idempotency: "keyed" },
      run: async (args) => {
        if (args.idempotencyKey === undefined) return fail("CONFLICT", { outcome: "partial" });
        return { id: args.input.id };
      },
    });
  });

  test("cannot return a code that is not declared", () => {
    expect(
      defineCommand({
        ...reading,
        execution: { effect: "write", idempotency: "keyed" },
        errors: ["NOT_FOUND"],
        run: async ({ input }) => {
          if (input.id === "") return fail("CONFLICT");
          return { id: input.id };
        },
      }),
    ).type.toRaiseError(/"CONFLICT"' is not assignable to type '"NOT_FOUND"/);
  });

  test("on a read command cannot report that something may have been applied", () => {
    expect(
      defineCommand({
        ...reading,
        execution: { effect: "read" },
        run: async ({ input }) => {
          if (input.id === "") return fail("CONFLICT", { outcome: "applied" });
          return { id: input.id };
        },
      }),
    ).type.toRaiseError(/"applied"' is not assignable to type '"not_applied"/);
  });

  test("cannot advise retry after a possible change unless the command is natural", () => {
    expect(
      defineCommand({
        ...reading,
        execution: { effect: "write", idempotency: "keyed" },
        run: async ({ input }) => {
          if (input.id === "") return fail("CONFLICT", { outcome: "partial", strategy: "retry" });
          return { id: input.id };
        },
      }),
    ).type.toRaiseError(/"retry"' is not assignable to type '/);
    expect(
      defineCommand({
        ...reading,
        execution: { effect: "destructive", idempotency: "none" },
        run: ({ input }) =>
          input.id === ""
            ? fail("UNAVAILABLE", { cause: "timeout", outcome: "unknown", strategy: "retry" })
            : { id: input.id },
      }),
    ).type.toRaiseError(/"retry"' is not assignable to type '/);
  });
});
