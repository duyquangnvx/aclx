import { defineCli, type OutputFlags, t } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

describe("OutputFlags", () => {
  test("allow --output when the whole output is one Resource type", () => {
    const output = t.file({ mimeType: "application/pdf" });

    expect<OutputFlags<typeof output>>().type.toBe<{ readonly output?: string }>();
    expect<OutputFlags<ReturnType<typeof output.describe>>>().type.toBe<{
      readonly output?: string;
    }>();
  });

  test("leave --output out for any other output", () => {
    const holding = z.object({ report: t.file() });

    expect<OutputFlags<typeof holding>>().type.toBe<{ readonly output?: never }>();
    expect<OutputFlags<z.ZodOptional<ReturnType<typeof t.file>>>>().type.toBe<{
      readonly output?: never;
    }>();
    expect<OutputFlags<z.ZodString>>().type.toBe<{ readonly output?: never }>();
  });
});

describe("outputBudget", () => {
  test("is a number of bytes on defineCli", () => {
    expect(defineCli).type.toBeCallableWith({
      name: "fixture",
      commands: {},
      outputBudget: 65_536,
    });
    expect(defineCli).type.not.toBeCallableWith({
      name: "fixture",
      commands: {},
      outputBudget: "64KiB",
    });
  });
});
