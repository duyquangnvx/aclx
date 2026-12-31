import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import { testCli } from "../../testing.ts";
import { cli } from "./tests/typed/cli.ts";

describe("a typed run", () => {
  test("renders flags so the handler receives the input", async () => {
    const input = { title: "Fix", count: 3, draft: true, labels: ["a", "b"], owner: { name: "q" } };

    const result = await testCli(cli).run("echo", input);

    expect(result).toMatchObject({ exitCode: 0, envelope: { ok: true, data: input } });
  });

  test("passes positionals, the last one an array, and values that look like flags", async () => {
    const input = {
      title: "--context",
      rest: ["-h", "-", "--"],
      count: -2,
      draft: false,
      labels: ["--version", "-x"],
      owner: { name: "-" },
    };

    const result = await testCli(cli).run("echo", input);

    expect(result).toMatchObject({ exitCode: 0, envelope: { ok: true, data: input } });
  });

  test("passes null and an empty array, which have no argv form, through the Input document", async () => {
    const input = { title: "Fix", labels: [], note: null, draft: true };

    const result = await testCli(cli).run("echo", input);

    expect(result).toMatchObject({ exitCode: 0, envelope: { ok: true, data: input } });
  });

  test("rejects when the module of the command prints while it loads", async () => {
    const noisy: typeof cli = {
      ...cli,
      commands: {
        ...cli.commands,
        status: async () => {
          // oxlint-disable-next-line eslint/no-restricted-globals -- The module writes Stray output on purpose.
          console.log("loading");
          return cli.commands.status();
        },
      },
    };

    await expect(testCli(noisy).run("status")).rejects.toThrow("Stray output");
  });

  test("rejects a stdin option when the input needs stdin for --input -", async () => {
    await expect(
      testCli(cli).run("echo", { title: "x", note: null }, { stdin: "text" }),
    ).rejects.toThrow(
      "testCli: this input renders as --input - with the document on stdin, so the run cannot also take the stdin option",
    );
  });

  test("takes no input when no field is required", async () => {
    const result = await testCli(cli).run("status");

    expect(result.envelope).toMatchObject({ ok: true, data: { status: "fine" } });
  });

  test("rejects a value that no Input document can hold", async () => {
    await expect(testCli(cli).run("echo", { title: "x", count: Number.NaN })).rejects.toThrow(
      "Expected an Input document of JSON values, got NaN at input.count",
    );
  });

  test("rejects a Command path the CLI does not have", async () => {
    const other = testCli({ ...cli, name: "other", commands: {} });

    await expect(other.run("status")).rejects.toThrow(
      "testCli: expected a Command path of the CLI 'other', got 'status'",
    );
  });
});

describe("a typed run's flags", () => {
  test("yes confirms a destructive command", async () => {
    const result = await testCli(cli).run("clean", { older: 3 }, { flags: { yes: true } });

    expect(result).toMatchObject({
      exitCode: 0,
      envelope: { ok: true, data: { removed: ["older-than-3"] } },
    });
  });

  test("yes: false passes no --yes", async () => {
    const result = await testCli(cli).run("clean", { older: 3 }, { flags: { yes: false } });

    expect(result.envelope).toMatchObject({ ok: false, error: { code: "CONFIRMATION_REQUIRED" } });
  });

  test("dryRun returns the plan", async () => {
    const result = await testCli(cli).run("clean", { older: 3 }, { flags: { dryRun: true } });

    expect(result).toMatchObject({
      exitCode: 0,
      envelope: { ok: true, plan: { remove: ["older-than-3"] } },
    });
  });

  test("idempotencyKey reaches the handler unchanged, even one that looks like a flag", async () => {
    const result = await testCli(cli).run("pay", {}, { flags: { idempotencyKey: "--k-1" } });

    expect(result.envelope).toMatchObject({ ok: true, data: { key: "--k-1" } });
  });

  test("timeout reaches the Run as the caller wrote it", async () => {
    const accepted = await testCli(cli).run("status", {}, { flags: { timeout: "1h" } });
    const refused = await testCli(cli).run("status", {}, { flags: { timeout: "-1h" } });

    expect(accepted.exitCode).toBe(0);
    expect(refused.envelope).toMatchObject({
      error: {
        code: "INVALID_INPUT",
        issues: [{ message: expect.stringContaining("'-1h'") as unknown }],
      },
    });
  });

  test("output writes the result to the caller's file", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "aclx-typed-"));
    const result = await testCli(cli, { cwd }).run(
      "export",
      { text: "hello" },
      { flags: { output: "out.txt" } },
    );

    expect(result.exitCode).toBe(0);
    expect(await readFile(join(cwd, "out.txt"), "utf8")).toBe("hello");
  });

  test("stay before -- when positionals render after it", async () => {
    const result = await testCli(cli).run(
      "echo",
      { title: "--context", rest: ["-x"] },
      { flags: { yes: true } },
    );

    expect(result.envelope).toMatchObject({ ok: true, data: { title: "--context", rest: ["-x"] } });
  });

  test("go with an input that renders as --input -", async () => {
    const result = await testCli(cli).run(
      "echo",
      { title: "x", note: null },
      { flags: { yes: true } },
    );

    expect(result.envelope).toMatchObject({ ok: true, data: { title: "x", note: null } });
  });

  test("fields narrow a Collection's items", async () => {
    const result = await testCli(cli).run("events", {}, { flags: { fields: ["title"] } });

    expect(result.envelope).toMatchObject({
      ok: true,
      data: [{ title: "one" }, { title: "two" }],
      meta: { fields: ["title"] },
    });
  });

  test("limit and cursor read one page", async () => {
    const result = await testCli(cli).run("events", {}, { flags: { limit: 1, cursor: "1" } });

    expect(result.envelope).toMatchObject({
      ok: true,
      data: [{ id: 2, title: "two" }],
      meta: { nextCursor: "2" },
    });
  });

  test("all reads every page", async () => {
    const result = await testCli(cli).run("events", {}, { flags: { all: true } });

    expect(result.envelope).toMatchObject({
      ok: true,
      data: [{ id: 1 }, { id: 2 }, { id: 3 }],
    });
  });

  test("a flag the command does not offer crosses the pipeline and fails there", async () => {
    // @ts-expect-error -- The type rejects dryRun on a command without a plan; the pipeline must reject it too.
    const result = await testCli(cli).run("status", {}, { flags: { dryRun: true } });

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", issues: [{ kind: "not_applicable" }] },
    });
  });

  test("rejects a key that is no Framework flag of a typed run", async () => {
    // @ts-expect-error -- The type rejects an unknown flag; an untyped caller gets the same answer at render.
    await expect(testCli(cli).run("status", {}, { flags: { bogus: true } })).rejects.toThrow(
      "Expected flags among yes, dryRun, idempotencyKey, output, fields, limit, cursor, all, timeout, profile, got 'bogus'",
    );
  });

  test("rejects a flag value of the wrong type", async () => {
    // @ts-expect-error -- The type rejects a string for a switch; an untyped caller gets the same answer at render.
    await expect(testCli(cli).run("status", {}, { flags: { yes: "y" } })).rejects.toThrow(
      'Expected flags.yes to be a boolean, got "y"',
    );
  });
});
