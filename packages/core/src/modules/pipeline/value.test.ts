import { describe, expect, test } from "vitest";
import { z } from "zod";

import { defineCli, t } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";

const issue = z.object({
  id: z.number(),
  title: z.string(),
  open: z.boolean(),
  owner: z.object({ login: z.string(), name: z.string().nullable(), email: z.email() }),
  milestone: z.string().optional(),
  labels: z.array(z.string()),
});

function returning(value: unknown, output: z.ZodType = issue): LoadedCommand {
  return {
    description: "Show an issue",
    output,
    execution: { effect: "read" },
    errors: [],
    run: () => value,
  };
}

const shown = {
  id: 42,
  title: "Fix it",
  open: true,
  owner: { login: "ada", name: null, email: "ada@example.com" },
  labels: ["bug"],
};

async function run(command: LoadedCommand, argv: readonly string[]) {
  const cli = defineCli({
    name: "fixture",
    commands: { show: async () => ({ input: command.input, default: command }) },
  });
  return testCli(cli).run(["show", ...argv]);
}

describe("--value", () => {
  test("prints a string bare with a newline, and no Envelope", async () => {
    const result = await run(returning(shown), ["--value", "title"]);

    expect(result).toMatchObject({ stdout: "Fix it\n", stderr: "", exitCode: 0, envelope: null });
  });

  test.each([
    ["id", "42\n"],
    ["open", "true\n"],
    ["owner.login", "ada\n"],
    ["owner.email", "ada@example.com\n"],
  ])("prints %s as JSON prints it", async (path, stdout) => {
    expect((await run(returning(shown), ["--value", path])).stdout).toBe(stdout);
  });

  test.each([["owner.name"], ["milestone"]])(
    "prints nothing and exits 0 for the null or absent %s",
    async (path) => {
      const result = await run(returning(shown), [`--value=${path}`]);

      expect(result).toMatchObject({ stdout: "", stderr: "", exitCode: 0, envelope: null });
    },
  );

  test("prints nothing for a field that is always null", async () => {
    const output = z.object({ field: z.null() });

    expect(await run(returning({ field: null }, output), ["--value", "field"])).toMatchObject({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
  });

  test("prints nothing under an absent optional object", async () => {
    const output = z.object({ owner: z.object({ login: z.string() }).optional() });

    expect(await run(returning({}, output), ["--value", "owner.login"])).toMatchObject({
      stdout: "",
      exitCode: 0,
    });
  });

  test.each([
    ["owner", "--value: 'owner' is an object; name one of its fields"],
    ["labels", "--value: 'labels' is or goes through an array"],
    ["labels.0", "--value: 'labels.0' is or goes through an array"],
    ["owner.phone", "--value: the output has no field 'owner.phone'"],
    ["title.length", "--value: the output has no field 'title.length'"],
    ["owner.", "--value expected keys joined by '.', got 'owner.'"],
  ])("rejects %s as INVALID_INPUT before the handler", async (path, message) => {
    let called = false;
    const command: LoadedCommand = {
      ...returning(shown),
      run: () => {
        called = true;
        return shown;
      },
    };
    const result = await run(command, ["--value", path]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", issues: [{ path: [], kind: "invalid", message }] },
    });
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(called).toBe(false);
  });

  const isObject = "--value: 'field' is an object; name one of its fields";
  const isUndeclared = "--value: 'field' is not declared as a scalar";
  const isScalarOrObject =
    "--value: 'field' may be a scalar or an object, so --value cannot print it; run without --value and read it from data";
  const isArray = "--value: 'field' is or goes through an array";
  const isScalarOrArray =
    "--value: 'field' may be a scalar or an array, so --value cannot print it; run without --value and read it from data";
  const isAnyShape =
    "--value: 'field' may be a scalar or an object or an array, so --value cannot print it; run without --value and read it from data";

  test.each([
    ["a file", t.file(), isObject],
    ["an optional object", z.object({ id: z.number() }).optional(), isObject],
    ["a nullable object", z.object({ id: z.number() }).nullable(), isObject],
    ["an object or null", z.union([z.object({ id: z.number() }), z.null()]), isObject],
    ["one of two objects", z.union([z.object({ a: z.string() }), t.file()]), isObject],
    ["unknown", z.unknown(), isUndeclared],
    ["text or unknown", z.union([z.string(), z.unknown()]), isUndeclared],
    ["text or a file", z.union([z.string(), t.file()]), isScalarOrObject],
    ["a file or text", z.union([t.file(), z.string()]), isScalarOrObject],
    [
      "a nested union of text and a file",
      z.union([z.union([z.string(), t.file()]).nullable(), z.number()]),
      isScalarOrObject,
    ],
    ["an array or null", z.array(z.string()).nullable(), isArray],
    ["text or an array", z.union([z.string(), z.array(z.string())]), isScalarOrArray],
    ["an array or text", z.union([z.array(z.string()), z.string()]).optional(), isScalarOrArray],
    [
      "text, an array or an object",
      z.union([z.string(), z.array(z.string()), z.object({ id: z.number() })]),
      isAnyShape,
    ],
  ])("rejects a field that is %s before the handler", async (_, field, message) => {
    let called = false;
    const command: LoadedCommand = {
      ...returning({}, z.object({ field })),
      run: () => {
        called = true;
        return {};
      },
    };
    const result = await run(command, ["--value", "field"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", issues: [{ path: [], kind: "invalid", message }] },
    });
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(called).toBe(false);
  });

  const amount = z.object({ amount: z.number() });

  test.each([
    ["z.pipe()", z.string().pipe(z.enum(["a", "b"])), "a", "field", "a\n"],
    ["z.preprocess()", z.preprocess(String, z.string()), 7, "field", "7\n"],
    ["z.codec()", z.stringbool(), "yes", "field", "true\n"],
    ["z.prefault()", z.string().prefault("a"), "b", "field", "b\n"],
    ["z.catch()", z.string().catch("a"), 7, "field", "a\n"],
    ["z.nonoptional()", z.nonoptional(z.string().optional()), "a", "field", "a\n"],
    ["z.exactOptional()", z.exactOptional(z.string()), "a", "field", "a\n"],
    ["z.templateLiteral()", z.templateLiteral(["v", z.number()]), "v7", "field", "v7\n"],
    ["z.intersection()", z.intersection(z.string(), z.email()), "a@b.co", "field", "a@b.co\n"],
    ["z.success()", z.success(z.string()), "a", "field", "true\n"],
    ["z.intersection() with any value", z.string().and(z.unknown()), "a", "field", "a\n"],
    [
      "one of two objects that share a key",
      z.intersection(z.object({ id: z.string() }), z.looseObject({ id: z.unknown() })),
      { id: "a" },
      "field.id",
      "a\n",
    ],
    ["an object in z.pipe()", z.unknown().pipe(amount), { amount: 7 }, "field.amount", "7\n"],
    ["an object in z.catch()", amount.catch({ amount: 7 }), 1, "field.amount", "7\n"],
    [
      "the second object of z.intersection()",
      z.intersection(z.object({ id: z.string() }), amount),
      { id: "a", amount: 7 },
      "field.amount",
      "7\n",
    ],
    ["z.date()", z.date(), new Date(0), "field", "1970-01-01T00:00:00.000Z\n"],
    ["a schema with an id", amount.meta({ id: "shop/Sum" }), { amount: 7 }, "field.amount", "7\n"],
    ["a type of its own", z.string().meta({ type: "currency" }), "eur", "field", "eur\n"],
  ])("prints a scalar declared with %s", async (_, field, value, path, stdout) => {
    const command = returning({ field: value }, z.object({ field }));

    expect(await run(command, ["--value", path])).toMatchObject({ stdout, exitCode: 0 });
  });

  test("rejects a scalar below a field that may be an array as going through an array", async () => {
    const owner = z.union([z.object({ login: z.string() }), z.array(z.string())]);
    const command = returning({ owner: [] }, z.object({ owner }));

    expect((await run(command, ["--value", "owner.login"])).envelope).toMatchObject({
      error: { issues: [{ message: "--value: 'owner.login' is or goes through an array" }] },
    });
  });

  test("rejects a path that a member of a union makes an array, also inside a wrapper", async () => {
    const lists = z.object({ id: z.array(z.string()) }).catch({ id: [] });
    const field = z.union([z.object({ id: z.string() }), lists]);
    const command = returning({ field: { id: "a" } }, z.object({ field }));

    expect((await run(command, ["--value", "field.id"])).envelope).toMatchObject({
      error: {
        issues: [
          {
            message:
              "--value: 'field.id' may be a scalar or an array, so --value cannot print it; run without --value and read it from data",
          },
        ],
      },
    });
  });

  test("still writes a failure Envelope to stderr", async () => {
    const throwing: LoadedCommand = {
      ...returning(shown),
      run: () => {
        throw new Error("boom");
      },
    };
    const result = await run(throwing, ["--value", "title"]);

    expect(result.stdout).toBe("");
    expect(result.envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
    expect(JSON.parse(result.stderr)).toEqual(result.envelope);
  });

  test("is given once", async () => {
    const result = await run(returning(shown), ["--value", "id", "--value", "title"]);

    expect(result.envelope).toMatchObject({
      error: {
        issues: [
          {
            path: [],
            kind: "source_conflict",
            message: "--value is given more than once; it takes a single value",
          },
        ],
      },
    });
  });
});

describe("warnings of a Run that prints no Envelope", () => {
  const warning: LoadedCommand = {
    ...returning(shown),
    run: ({ warn }) => {
      warn("using a cached token");
      warn("the index is stale");
      return shown;
    },
  };

  test("go to stderr as one JSON line each under --verbose", async () => {
    const result = await run(warning, ["--value", "title", "--verbose"]);

    expect(result).toMatchObject({ stdout: "Fix it\n", exitCode: 0, envelope: null });
    expect(result.stderr).toBe(
      '{"warning":{"code":"APP_WARNING","message":"using a cached token"}}\n' +
        '{"warning":{"code":"APP_WARNING","message":"the index is stale"}}\n',
    );
  });

  test("are not printed without --verbose", async () => {
    const result = await run(warning, ["--value", "title"]);

    expect(result).toMatchObject({ stdout: "Fix it\n", stderr: "", envelope: null });
  });
});
