import { type CatalogError, defineCommand, fail, type Failure } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const output = z.object({ id: z.string() });

const declaring = <const C extends string>(code: C) => ({
  description: "Find",
  output,
  execution: { effect: "read" } as const,
  errors: [code] as const,
  run: () => ({ id: "1" }),
});

describe("fail", () => {
  test("takes a code's typed details", () => {
    expect(fail("AMBIGUOUS", { candidates: ["a"] }).details).type.toBe<{
      readonly candidates: readonly string[];
    }>();
    expect(fail).type.not.toBeCallableWith("AMBIGUOUS");
    expect(fail).type.not.toBeCallableWith("AMBIGUOUS", { candidates: [1] });
    expect(fail).type.not.toBeCallableWith("UNAVAILABLE", { cause: "disk" });
    expect(fail).type.toBeCallableWith("NOT_FOUND");
    expect(fail).type.not.toBeCallableWith("NOT_FOUND", { id: "42" });
  });

  test("rejects the codes only the framework raises", () => {
    expect(fail).type.not.toBeCallableWith("INTERNAL");
    expect(fail).type.not.toBeCallableWith("OUTPUT_LIMIT_EXCEEDED", {
      size: 1,
      limit: 1,
      envelope: { path: "/x", mimeType: "application/json", size: 1 },
    });
    expect(fail).type.not.toBeCallableWith("UNKNOWN_COMMAND", { candidates: ["a"] });
    expect(fail).type.not.toBeCallableWith("CONFIRMATION_REQUIRED");
    expect(fail).type.not.toBeCallableWith("ARTIFACT_WRITE_FAILED");
    expect(fail).type.not.toBeCallableWith("DEADLINE_EXCEEDED", { timeoutMs: 1 });
    expect(fail).type.not.toBeCallableWith("CANCELLED", { signal: "SIGINT" });
    expect(fail).type.not.toBeCallableWith("STDOUT_CLOSED");
    expect(fail).type.not.toBeCallableWith("NOPE");
  });

  test("keeps the outcome and strategy it was given as literals", () => {
    const failed = fail("CONFLICT", { outcome: "partial", strategy: "manual" });
    expect(failed.outcome).type.toBe<"partial">();
    expect(failed.strategy).type.toBe<"manual">();
    expect(fail("CONFLICT").outcome).type.toBe<"not_applied">();
    expect(fail).type.not.toBeCallableWith("CONFLICT", { outcome: "not_started" });
  });
});

describe("a handler's returned failure", () => {
  test("must use a declared code", () => {
    expect(defineCommand).type.toBeCallableWith({
      description: "Find",
      output,
      execution: { effect: "read" },
      errors: ["NOT_FOUND"] as const,
      run: () => fail("NOT_FOUND"),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      description: "Find",
      output,
      execution: { effect: "read" },
      errors: ["NOT_FOUND"] as const,
      run: () => fail("CONFLICT"),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      description: "Find",
      output,
      execution: { effect: "read" },
      run: () => fail("NOT_FOUND"),
    });
  });

  test("cannot declare a code only the framework raises", () => {
    expect(defineCommand).type.not.toBeCallableWith(declaring("UNKNOWN_COMMAND"));
    expect(defineCommand).type.not.toBeCallableWith(declaring("INVALID_INPUT"));
    expect(defineCommand).type.not.toBeCallableWith(declaring("CONFIRMATION_REQUIRED"));
    expect(defineCommand).type.not.toBeCallableWith(declaring("OUTPUT_LIMIT_EXCEEDED"));
    expect(defineCommand).type.not.toBeCallableWith(declaring("INTERNAL"));
    expect(defineCommand).type.not.toBeCallableWith(declaring("DEADLINE_EXCEEDED"));
    expect(defineCommand).type.not.toBeCallableWith(declaring("CANCELLED"));
    expect(defineCommand).type.not.toBeCallableWith(declaring("STDOUT_CLOSED"));
    expect(defineCommand).type.not.toBeCallableWith(declaring("ARTIFACT_WRITE_FAILED"));
    expect(defineCommand).type.toBeCallableWith(declaring("NOT_FOUND"));
  });

  test("on a read command reports only that nothing was applied", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      description: "Find",
      output,
      execution: { effect: "read" },
      errors: ["CONFLICT"],
      run: () => fail("CONFLICT", { outcome: "applied" }),
    });
  });

  test("advises retry after a possible change only on a natural command", () => {
    expect(defineCommand).type.toBeCallableWith({
      description: "Put",
      output,
      execution: { effect: "write", idempotency: "natural" },
      errors: ["UNAVAILABLE"],
      run: () => fail("UNAVAILABLE", { cause: "timeout", outcome: "unknown", strategy: "retry" }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      description: "Post",
      output,
      execution: { effect: "write", idempotency: "keyed" },
      errors: ["UNAVAILABLE"],
      run: () => fail("UNAVAILABLE", { cause: "timeout", outcome: "unknown", strategy: "retry" }),
    });
    expect(defineCommand).type.not.toBeCallableWith({
      description: "Delete",
      output,
      execution: { effect: "destructive", idempotency: "none" },
      errors: ["CONFLICT"],
      run: async () => fail("CONFLICT", { outcome: "partial", strategy: "retry" }),
    });
    expect(defineCommand).type.toBeCallableWith({
      description: "Post",
      output,
      execution: { effect: "write", idempotency: "keyed" },
      errors: ["UNAVAILABLE"],
      run: () => fail("UNAVAILABLE", { cause: "network", strategy: "retry" }),
    });
  });
});

describe("the failure Envelope", () => {
  test("is a union discriminated by code", () => {
    type ErrorOf<C extends CatalogError["code"]> = Extract<Failure["error"], { code: C }>;
    expect<ErrorOf<"RATE_LIMITED">["details"]>().type.toBe<{
      readonly retryAfterMs: number | null;
    }>();
    expect<ErrorOf<"UNKNOWN_COMMAND">["details"]>().type.toBe<{
      readonly candidates: readonly string[];
    }>();
    expect<ErrorOf<"DEADLINE_EXCEEDED">["details"]>().type.toBe<{ readonly timeoutMs: number }>();
    expect<ErrorOf<"CANCELLED">["details"]>().type.toBe<{
      readonly signal: "SIGINT" | "SIGTERM";
    }>();
    expect<ErrorOf<"NOT_FOUND">>().type.not.toHaveProperty("details");
    expect<ErrorOf<"INTERNAL">["recovery"]["strategy"]>().type.toBe<
      "retry" | "retry_same_key" | "reconcile" | "correct_input" | "manual" | "none"
    >();
  });

  test("gives the suggested command in each of its forms, or none of them", () => {
    expect<Failure["error"]["recovery"]["command"]>().type.toBe<string | undefined>();
    expect<Failure["error"]["recovery"]["argv"]>().type.toBe<readonly string[] | undefined>();
    expect<Failure["error"]["recovery"]>().type.toHaveProperty("stdin");
  });
});
