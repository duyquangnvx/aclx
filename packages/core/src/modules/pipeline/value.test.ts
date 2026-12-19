import { describe, expect, test } from "vitest";
import { z } from "zod";

import { defineCli } from "../../index.ts";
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
