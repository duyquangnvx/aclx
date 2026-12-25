import { join } from "node:path";

import { beforeEach, describe, expect, test } from "vitest";

import { testCli } from "../../testing.ts";
import { broken, cli, declared, disabled, loaded } from "./tests/cli.ts";

const PACKAGES = join(import.meta.dirname, "tests", "packages");
const FULL = join(PACKAGES, "full");

beforeEach(() => {
  loaded.length = 0;
});

describe("--version", () => {
  test("prints the package.json version as text and exits 0", async () => {
    const result = await testCli(cli, { packageRoot: FULL }).run(["--version"]);

    expect(result).toEqual({
      exitCode: 0,
      stdout: "1.2.3\n",
      stderr: "",
      artifacts: [],
      envelope: null,
    });
  });

  test("answers after an unknown command and invalid flags without loading a command", async () => {
    const result = await testCli(cli, { packageRoot: FULL }).run([
      "greet",
      "--nope",
      "--version",
      "extra",
    ]);

    expect(result).toMatchObject({ exitCode: 0, stdout: "1.2.3\n" });
    expect(loaded).toEqual([]);
  });

  test.each([
    [["greet", "--version", "--timeout"]],
    [["greet", "--timeout", "nonsense", "--version"]],
    [["greet", "--timeout", "1ms", "--version"]],
  ])("answers whatever --timeout says in %j", async (argv) => {
    const result = await testCli(cli, { packageRoot: FULL }).run(argv);

    expect(result).toMatchObject({ exitCode: 0, stdout: "1.2.3\n", stderr: "" });
  });

  test("is a plain argument after --", async () => {
    const result = await testCli(cli, { packageRoot: FULL }).run(["nope", "--", "--version"]);

    expect(result).toMatchObject({ exitCode: 2, envelope: { error: { code: "UNKNOWN_COMMAND" } } });
  });

  test("without a version in package.json is INTERNAL on stderr, exit 5, with no runId", async () => {
    const result = await testCli(cli, { packageRoot: join(PACKAGES, "no-version") }).run([
      "--version",
    ]);

    expect(result).toMatchObject({
      exitCode: 5,
      stdout: "",
      envelope: { ok: false, error: { code: "INTERNAL" }, meta: { durationMs: 0, warnings: [] } },
    });
    expect(result.stderr.split("\n")).toHaveLength(2);
    expect(result.envelope?.meta).not.toHaveProperty("runId");
    expect(result.thrown).toBeInstanceOf(Error);
  });
});

describe("--context", () => {
  test("reports name, version and the conventional docs and changelog as absolute paths", async () => {
    const result = await testCli(cli, { packageRoot: FULL }).run(["--context"]);

    const envelope = {
      ok: true,
      data: {
        name: "fixture",
        version: "1.2.3",
        docs: join(FULL, "docs"),
        changelog: join(FULL, "CHANGELOG.md"),
        app: null,
      },
      meta: { durationMs: 0, warnings: [] },
    };
    expect(result).toEqual({
      exitCode: 0,
      artifacts: [],
      stdout: `${JSON.stringify(envelope)}\n`,
      stderr: "",
      envelope,
    });
  });
});

describe("--context resources and extension", () => {
  test("is null for a missing conventional resource, with no warning", async () => {
    const result = await testCli(cli, { packageRoot: join(PACKAGES, "bare") }).run(["--context"]);

    expect(result.envelope).toMatchObject({
      data: { version: "0.1.0", docs: null, changelog: null },
      meta: { warnings: [] },
    });
  });

  test("resolves declared paths and warns, naming the path, for a missing one", async () => {
    const result = await testCli(declared, { packageRoot: FULL }).run(["--context"]);

    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
    expect(result.envelope).toEqual({
      ok: true,
      data: {
        name: "declared",
        version: "1.2.3",
        docs: join(FULL, "docs"),
        changelog: null,
        app: { region: "eu", flags: [1, true, null] },
      },
      meta: {
        durationMs: 0,
        warnings: [
          { code: "MISSING_RESOURCE", message: `Expected a file at ${join(FULL, "HISTORY.md")}` },
        ],
      },
    });
  });

  test("reports a resource turned off with false as null", async () => {
    const result = await testCli(disabled, { packageRoot: FULL }).run(["--context"]);

    expect(result.envelope).toMatchObject({
      data: { docs: null, changelog: null },
      meta: { warnings: [] },
    });
  });

  test("turns a throwing extension into app null and a warning, still exit 0", async () => {
    const result = await testCli(broken, { packageRoot: FULL }).run(["--context"]);

    expect(result).toMatchObject({
      exitCode: 0,
      stderr: "",
      envelope: {
        ok: true,
        data: { app: null },
        meta: {
          warnings: [{ code: "CONTEXT_FAILED", message: "The context extension threw" }],
        },
      },
    });
  });

  test("without a version still exits 0, with version null and a warning", async () => {
    const result = await testCli(cli, { packageRoot: join(PACKAGES, "no-version") }).run([
      "--context",
    ]);

    expect(result).toMatchObject({
      exitCode: 0,
      stderr: "",
      envelope: { data: { version: null }, meta: { warnings: [{ code: "MISSING_VERSION" }] } },
    });
  });

  test("returns the same result at any position, without loading a command", async () => {
    const client = testCli(cli, { packageRoot: FULL });
    const first = await client.run(["--context"]);
    const later = await client.run(["greet", "--bad=1", "--context", "-x"]);

    expect(later).toEqual(first);
    expect(loaded).toEqual([]);
  });
});
