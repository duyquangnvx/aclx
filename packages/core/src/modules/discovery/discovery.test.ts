import { join } from "node:path";

import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";

import { type Cli, defineCli, type Json } from "../../index.ts";
import { testCli } from "../../testing.ts";
import { broken, cli, declared, disabled, loaded } from "./tests/cli.ts";

const PACKAGES = join(import.meta.dirname, "tests", "packages");
const FULL = join(PACKAGES, "full");

const auth: NonNullable<Cli["auth"]> = {
  server: "url",
  methods: ["token"],
  load: async () => ({ default: () => ({}) }),
};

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
        environment: {},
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

describe("--context and the environment", () => {
  const configured = defineCli({
    name: "fixture",
    commands: cli.commands,
    settings: {
      url: z.url().describe("The service's URL"),
      timeoutMs: z.number().default(25_000).describe("How long to wait, in milliseconds"),
      team: z.string().optional(),
    },
  });

  const extension: Json = { environment: {}, region: "eu" };
  const claiming: Cli = { ...configured, context: () => extension };

  test("lists the variable of each Setting and that of the Profile, and reads no value", async () => {
    const env = { FIXTURE_URL: "https://pods.example", FIXTURE_TIMEOUT_MS: "soon" };

    const result = await testCli(configured, { packageRoot: FULL, env }).run(["--context"]);

    expect(result.envelope).toMatchObject({
      ok: true,
      meta: { warnings: [] },
      data: {
        environment: {
          FIXTURE_URL: { description: "The service's URL", required: true },
          FIXTURE_TIMEOUT_MS: {
            description: "How long to wait, in milliseconds",
            required: false,
          },
          FIXTURE_TEAM: { description: null, required: false },
          FIXTURE_PROFILE: {
            description: "The Profile to use when --profile names none",
            required: false,
          },
        },
      },
    });
    expect(result.stdout).not.toContain("pods.example");
  });

  test("lists the variable of the token when the CLI declares auth, and not its value", async () => {
    const env = { FIXTURE_TOKEN: "token-ana" };
    const client = testCli({ ...configured, auth }, { packageRoot: FULL, env });

    const result = await client.run(["--context"]);

    expect(result.envelope).toHaveProperty("data.environment.FIXTURE_TOKEN", {
      description: "An access token that signs one call in, without a Profile",
      required: false,
    });
    expect(result.envelope).toHaveProperty("data.environment.FIXTURE_URL");
    expect(result.stdout).not.toContain("token-ana");
  });

  test("keeps 'environment' from the extension, with a warning", async () => {
    const result = await testCli(claiming, { packageRoot: FULL }).run(["--context"]);

    expect(result).toMatchObject({ exitCode: 0, stderr: "" });
    expect(result.envelope).toMatchObject({
      ok: true,
      data: { app: null, environment: { FIXTURE_URL: { required: true } } },
      meta: {
        warnings: [
          {
            code: "CONTEXT_FAILED",
            message:
              "The context extension returned 'environment', a key the framework keeps for the variables of the CLI",
          },
        ],
      },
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
        environment: {},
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

  test("turns an extension's value that JSON cannot carry into app null and a warning", async () => {
    const uncarried: Cli = {
      ...disabled,
      // @ts-expect-error -- The type refuses a BigInt, and a value from a library without types gets past it.
      context: () => ({ total: 1n }),
    };

    const result = await testCli(uncarried, { packageRoot: FULL }).run(["--context"]);

    expect(result).toMatchObject({
      exitCode: 0,
      stderr: "",
      envelope: {
        ok: true,
        data: { app: null },
        meta: {
          warnings: [
            {
              code: "CONTEXT_FAILED",
              message: "The context extension returned a value that JSON cannot carry",
            },
          ],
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
