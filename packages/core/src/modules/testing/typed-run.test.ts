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
