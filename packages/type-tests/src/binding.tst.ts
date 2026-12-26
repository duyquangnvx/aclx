import { defineCommand } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const base = {
  description: "Bind",
  output: z.null(),
  execution: { effect: "read" },
  run: () => null,
} as const;

describe("input keys", () => {
  test("accepts camelCase keys", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      input: { dueDate: z.string(), maxRetry2: z.number() },
    });
  });

  test("rejects two capitals in a row, '_' and '-'", () => {
    expect(defineCommand).type.not.toBeCallableWith({ ...base, input: { userID: z.string() } });
    expect(defineCommand).type.not.toBeCallableWith({ ...base, input: { user_id: z.string() } });
    expect(defineCommand).type.not.toBeCallableWith({ ...base, input: { "user-id": z.string() } });
  });

  test("names the rule in the error", () => {
    expect(defineCommand({ ...base, input: { userID: z.string() } })).type.toRaiseError(
      "Input key 'userID' must not have two capitals in a row, '_' or '-'",
    );
  });
});

describe("the handler", () => {
  test("receives the parsed input", () => {
    defineCommand({
      ...base,
      input: {
        title: z.string(),
        count: z.number().default(1),
        tags: z.array(z.string()).optional(),
      },
      run: ({ input }) => {
        expect(input).type.toBe<{ title: string; count: number; tags?: string[] | undefined }>();
        return null;
      },
    });
  });

  test("receives an empty input when the shape is omitted", () => {
    defineCommand({
      ...base,
      run: ({ input }) => {
        expect(input).type.toBe<Record<string, never>>();
        return null;
      },
    });
  });
});

describe("cli.positional", () => {
  const input = {
    source: z.string(),
    target: z.string().optional(),
    files: z.array(z.string()),
    filter: z.object({ status: z.string() }),
  };

  test("accepts required scalars, then optional ones, then an array", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      input: { ...input, files: z.array(z.string()).optional() },
      cli: { positional: ["source", "target", "files"] },
    });
  });

  test("rejects a key that is not in the input", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      input,
      cli: { positional: ["nope"] },
    });
  });

  test("rejects a non-scalar field", () => {
    expect(defineCommand({ ...base, input, cli: { positional: ["filter"] } })).type.toRaiseError(
      "Positional 'filter' must be a scalar field or an array of scalars",
    );
  });

  test("rejects an array that is not last", () => {
    expect(
      defineCommand({ ...base, input, cli: { positional: ["files", "source"] } }),
    ).type.toRaiseError("Positional 'files' is an array, so it must be the last positional");
  });

  test("rejects a required positional after an optional one", () => {
    expect(
      defineCommand({ ...base, input, cli: { positional: ["target", "source"] } }),
    ).type.toRaiseError(
      "Positional 'source' is required, so it must come before every optional positional",
    );
  });
});

describe("cli.alias", () => {
  const input = { title: z.string(), force: z.boolean() };

  test("accepts one letter per flag", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      input,
      cli: { alias: { title: "t", force: "F" } },
    });
  });

  test("rejects more than one letter", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      input,
      cli: { alias: { title: "tt" } },
    });
  });

  test("rejects a key that is not in the input", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      input,
      cli: { alias: { nope: "n" } },
    });
  });

  test("rejects a positional, which has no flag", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      input,
      cli: { positional: ["title"], alias: { title: "t" } },
    });
  });
});

describe("cli.file", () => {
  const input = {
    body: z.string(),
    summary: z.string().nullable().optional(),
    level: z.enum(["low", "high"]),
    count: z.number(),
  };

  test("accepts string fields", () => {
    expect(defineCommand).type.toBeCallableWith({
      ...base,
      input,
      cli: { file: ["body", "summary", "level"] },
    });
  });

  test("rejects a field that is not a string", () => {
    expect(defineCommand({ ...base, input, cli: { file: ["count"] } })).type.toRaiseError(
      "cli.file 'count' must name a string field",
    );
  });

  test("rejects a key that is not in the input", () => {
    expect(defineCommand).type.not.toBeCallableWith({ ...base, input, cli: { file: ["nope"] } });
  });

  test("rejects a positional, which has no flag", () => {
    expect(
      defineCommand({ ...base, input, cli: { positional: ["body"], file: ["body"] } }),
    ).type.toRaiseError("cli.file 'body' names a positional, which has no flag");
  });
});

describe("cli.secret", () => {
  const input = {
    password: z.string(),
    pin: z.string().nullable().optional(),
    count: z.number(),
    codes: z.array(z.string()),
  };

  test("accepts string fields, which reach the handler as text", () => {
    defineCommand({
      ...base,
      input,
      cli: { secret: ["password", "pin"] },
      run: ({ input: { password } }) => {
        expect(password).type.toBe<string>();
        return null;
      },
    });
  });

  test("rejects a field that is not a string", () => {
    expect(defineCommand({ ...base, input, cli: { secret: ["count"] } })).type.toRaiseError(
      "cli.secret 'count' must name a string field",
    );
    expect(defineCommand({ ...base, input, cli: { secret: ["codes"] } })).type.toRaiseError(
      "cli.secret 'codes' must name a string field",
    );
  });

  test("rejects a key that is not in the input", () => {
    expect(defineCommand).type.not.toBeCallableWith({ ...base, input, cli: { secret: ["nope"] } });
  });

  test("rejects a positional, whose value is on the command line", () => {
    expect(
      defineCommand({ ...base, input, cli: { positional: ["password"], secret: ["password"] } }),
    ).type.toRaiseError(
      "cli.secret 'password' names a positional, whose value is on the command line",
    );
  });

  test("rejects a field that is also in cli.file", () => {
    expect(
      defineCommand({ ...base, input, cli: { file: ["password"], secret: ["password"] } }),
    ).type.toRaiseError("cli.secret 'password' is also in cli.file; list it only in cli.secret");
  });

  test("rejects an alias, which would take the value on the command line", () => {
    expect(defineCommand).type.not.toBeCallableWith({
      ...base,
      input,
      cli: { secret: ["password"], alias: { password: "p" } },
    });
  });
});
