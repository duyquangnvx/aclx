import { join } from "node:path";

import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";

import type { Cli } from "../../index.ts";
import { testCli } from "../../testing.ts";
import { broken, cli, loaded, withDeps } from "./tests/help/cli.ts";

const FULL = join(import.meta.dirname, "tests", "packages", "full");
const DRAFT = "https://json-schema.org/draft/2020-12/schema";

const auth: NonNullable<Cli["auth"]> = {
  server: "url",
  methods: ["token"],
  load: async () => ({ default: () => ({}) }),
};

beforeEach(() => {
  loaded.length = 0;
});

async function schema(argv: readonly string[]): Promise<unknown> {
  const result = await testCli(cli, { packageRoot: FULL }).run(argv);
  expect(result).toMatchObject({ exitCode: 0, stderr: "" });
  expect(result.stdout).toBe(`${JSON.stringify(result.envelope)}\n`);
  expect(result.envelope?.meta).toEqual({ durationMs: 0, warnings: [] });
  return result.envelope?.ok === true ? result.envelope.data : undefined;
}

describe("leaf --schema", () => {
  test("gives the Input document and data as JSON Schemas, with Binding keywords, the plan, execution and errors", async () => {
    const data = await schema(["issue", "close", "--schema", "--bad"]);

    expect(data).toEqual({
      command: "issue close",
      description: "Close an issue",
      input: {
        $schema: DRAFT,
        type: "object",
        properties: {
          id: { type: "string", description: "The issue to close", "aclx-positional": 0 },
          reason: {
            default: "done",
            type: "string",
            enum: ["done", "duplicate"],
            description: "Why it is closed",
            "aclx-flag": "--reason",
            "aclx-alias": "-r",
          },
          count: { type: "integer", minimum: 1, maximum: 10, "aclx-flag": "--count" },
          force: { type: "boolean", "aclx-flag": "--force" },
          labels: { type: "array", items: { type: "string" }, "aclx-flag": "--labels" },
          note: { type: "string", "aclx-flag": "--note", "aclx-file-flag": "--note-file" },
          meta: {
            type: "object",
            properties: { source: { type: "string" } },
            required: ["source"],
            "aclx-flag": "--meta",
          },
        },
        required: ["id"],
        additionalProperties: false,
      },
      output: {
        data: {
          $schema: DRAFT,
          type: "object",
          properties: {
            id: { type: "string" },
            closed: { type: "boolean" },
            by: {
              type: "object",
              properties: {
                name: { type: "string" },
                email: {
                  anyOf: [
                    {
                      type: "string",
                      format: "email",
                      pattern: expect.any(String) as unknown,
                    },
                    { type: "null" },
                  ],
                },
              },
              required: ["name", "email"],
              additionalProperties: false,
            },
            tags: { type: "array", items: { type: "string" } },
          },
          required: ["id", "closed", "by", "tags"],
          additionalProperties: false,
        },
        plan: {
          $schema: DRAFT,
          type: "object",
          properties: { closes: { type: "string" } },
          required: ["closes"],
          additionalProperties: false,
        },
        collection: null,
      },
      execution: { effect: "write", idempotency: "natural", confirm: "conditional", dryRun: true },
      errors: [
        "NOT_FOUND",
        "CONFLICT",
        "USER_ACTION_REQUIRED",
        "INVALID_INPUT",
        "CONFIRMATION_REQUIRED",
        "OUTPUT_LIMIT_EXCEEDED",
        "DEADLINE_EXCEEDED",
        "CANCELLED",
        "STDOUT_CLOSED",
        "INTERNAL",
        "ARTIFACT_WRITE_FAILED",
      ],
      examples: [],
    });
    expect(loaded).toEqual(["close"]);
  });

  test("on a keyed command names the Idempotency key flag; a read one never needs --yes", async () => {
    expect(await schema(["purge", "--schema"])).toMatchObject({
      execution: {
        effect: "destructive",
        idempotency: "keyed",
        confirm: "always",
        dryRun: false,
        idempotencyKeyFlag: "--idempotency-key",
      },
      output: { plan: null, collection: null },
    });
    expect(await schema(["status", "--schema"])).toMatchObject({
      execution: { effect: "read", idempotency: null, confirm: "never", dryRun: false },
      errors: [
        "USER_ACTION_REQUIRED",
        "INVALID_INPUT",
        "OUTPUT_LIMIT_EXCEEDED",
        "DEADLINE_EXCEEDED",
        "CANCELLED",
        "INTERNAL",
        "ARTIFACT_WRITE_FAILED",
      ],
    });
  });

  test("lists the Dependencies factory's codes after the declared ones, without loading it", async () => {
    const result = await testCli(withDeps, { packageRoot: FULL }).run([
      "issue",
      "close",
      "--schema",
    ]);

    expect(result.envelope).toMatchObject({
      ok: true,
      data: {
        errors: [
          "NOT_FOUND",
          "CONFLICT",
          "AUTH_REQUIRED",
          "USER_ACTION_REQUIRED",
          "INVALID_INPUT",
          "CONFIRMATION_REQUIRED",
          "OUTPUT_LIMIT_EXCEEDED",
          "DEADLINE_EXCEEDED",
          "CANCELLED",
          "STDOUT_CLOSED",
          "INTERNAL",
          "ARTIFACT_WRITE_FAILED",
        ],
      },
    });
    expect(loaded).toEqual(["close"]);
  });

  test("lists the codes of its Settings and Profiles for every command of a CLI with Settings, and those of --profile for the framework's own", async () => {
    const configured = { ...withDeps, settings: { url: z.string() } };
    const client = testCli(configured, { packageRoot: FULL });

    const read = await client.run(["status", "--schema"]);
    const own = await client.run(["self", "skills", "status", "--schema"]);

    expect(read.envelope).toHaveProperty("data.errors", [
      "AUTH_REQUIRED",
      "USER_ACTION_REQUIRED",
      "AMBIGUOUS",
      "NOT_FOUND",
      "INVALID_INPUT",
      "OUTPUT_LIMIT_EXCEEDED",
      "DEADLINE_EXCEEDED",
      "CANCELLED",
      "INTERNAL",
      "ARTIFACT_WRITE_FAILED",
    ]);
    expect(own.envelope).toHaveProperty("data.errors", [
      "USER_ACTION_REQUIRED",
      "NOT_FOUND",
      "INVALID_INPUT",
      "OUTPUT_LIMIT_EXCEEDED",
      "DEADLINE_EXCEEDED",
      "CANCELLED",
      "INTERNAL",
      "ARTIFACT_WRITE_FAILED",
    ]);
  });

  test("lists AUTH_REQUIRED for every command of a CLI with auth, but not for the framework's own", async () => {
    const { deps: _deps, ...bare } = withDeps;
    const client = testCli({ ...bare, settings: { url: z.url() }, auth }, { packageRoot: FULL });

    const read = await client.run(["status", "--schema"]);
    const own = await client.run(["self", "skills", "status", "--schema"]);

    expect(read.envelope).toHaveProperty("data.errors", [
      "USER_ACTION_REQUIRED",
      "AMBIGUOUS",
      "NOT_FOUND",
      "AUTH_REQUIRED",
      "INVALID_INPUT",
      "OUTPUT_LIMIT_EXCEEDED",
      "DEADLINE_EXCEEDED",
      "CANCELLED",
      "INTERNAL",
      "ARTIFACT_WRITE_FAILED",
    ]);
    expect(own.envelope).not.toHaveProperty(
      "data.errors",
      expect.arrayContaining(["AUTH_REQUIRED"]),
    );
  });

  test("lists UNAVAILABLE too when a sign-in can expire, so that the framework renews it", async () => {
    const { deps: _deps, ...bare } = withDeps;
    const renewed = { ...auth, methods: ["device"] } as const;
    const client = testCli(
      { ...bare, settings: { url: z.url() }, auth: renewed },
      { packageRoot: FULL },
    );

    const read = await client.run(["status", "--schema"]);

    expect(read.envelope).toHaveProperty(
      "data.errors",
      expect.arrayContaining(["AUTH_REQUIRED", "UNAVAILABLE"]),
    );
  });

  test.each(["login", "finish", "logout"])(
    "lists the codes of the Profile it acts on for self auth %s",
    async (name) => {
      const { deps: _deps, ...bare } = withDeps;
      const waiting = { ...auth, methods: ["device"] } as const;
      const client = testCli(
        { ...bare, settings: { url: z.url() }, auth: waiting },
        { packageRoot: FULL },
      );

      const own = await client.run(["self", "auth", name, "--schema"]);

      expect(own.envelope).toHaveProperty(
        "data.errors",
        expect.arrayContaining(["USER_ACTION_REQUIRED", "AMBIGUOUS", "NOT_FOUND"]),
      );
    },
  );

  test("publishes a Collection's fields and paging", async () => {
    expect(await schema(["issue", "list", "--schema"])).toMatchObject({
      output: {
        data: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "string" }, title: { type: "string" } },
          },
        },
        plan: null,
        collection: {
          fields: ["id", "title"],
          defaultFields: ["id"],
          pagination: { defaultLimit: 20, maxLimit: 100, consistency: "live" },
        },
      },
    });
  });

  test("shows a Resource result as its File reference, named by a vendor keyword", async () => {
    expect(await schema(["report", "--schema"])).toMatchObject({
      input: {
        properties: {
          logo: {
            type: "string",
            minLength: 1,
            description: "A logo",
            "aclx-type": "file",
            "aclx-flag": "--logo",
          },
        },
      },
      output: {
        data: {
          properties: {
            report: {
              type: "object",
              properties: {
                path: { type: "string" },
                mimeType: { type: "string" },
                size: { type: "number" },
              },
              required: ["path", "mimeType", "size"],
              description: "The report",
              "aclx-type": "file",
            },
            preview: {
              type: "object",
              required: ["path", "mimeType", "size", "width", "height"],
              "aclx-type": "image",
            },
          },
        },
      },
    });
  });

  test("fails as INTERNAL, exit 5, for a schema JSON Schema cannot represent, never emitting {}", async () => {
    const result = await testCli(broken, { packageRoot: FULL }).run(["odd", "--schema"]);

    expect(result).toMatchObject({
      exitCode: 5,
      stdout: "",
      envelope: { error: { code: "INTERNAL", message: "Unexpected error in broken odd --schema" } },
    });
    expect(result.thrown).toBeInstanceOf(Error);
  });
});

describe("group and root --schema", () => {
  test("a group gives an index of its children, loading no grandchild", async () => {
    expect(await schema(["issue", "--schema"])).toEqual({
      path: "issue",
      description: "Work with issues",
      commands: [
        {
          kind: "command",
          name: "close",
          path: "issue close",
          description: "Close an issue",
          effect: "write",
        },
        {
          kind: "command",
          name: "list",
          path: "issue list",
          description: "List issues",
          effect: "read",
        },
        { kind: "group", name: "label", path: "issue label", description: "Manage labels" },
      ],
    });
    expect(loaded).toEqual(["close", "list"]);
  });

  test("the root adds the Envelope version and every code's exit code and details shape", async () => {
    const data = await schema(["--schema"]);

    expect(data).toMatchObject({
      name: "fixture",
      version: "1.2.3",
      description: "Track issues from the shell",
      envelopeVersion: 0,
      commands: [
        { kind: "group", name: "issue", path: "issue", description: "Work with issues" },
        { kind: "command", name: "purge", effect: "destructive" },
        { kind: "command", name: "report", effect: "read" },
        { kind: "command", name: "status", effect: "read" },
        { kind: "group", name: "self", path: "self" },
      ],
    });
    expect(data).toHaveProperty("errors", {
      NOT_FOUND: { exitCodes: [1], details: null },
      AMBIGUOUS: {
        exitCodes: [1],
        details: {
          $schema: DRAFT,
          type: "object",
          properties: { candidates: { type: "array", items: { type: "string" } } },
          required: ["candidates"],
          additionalProperties: false,
        },
      },
      CONFLICT: { exitCodes: [1], details: null },
      USER_ACTION_REQUIRED: { exitCodes: [1], details: null },
      UNKNOWN_COMMAND: {
        exitCodes: [2],
        details: expect.objectContaining({ required: ["candidates"] }) as unknown,
      },
      INVALID_INPUT: {
        exitCodes: [2],
        details: null,
        issues: {
          $schema: DRAFT,
          type: "array",
          items: {
            type: "object",
            properties: {
              path: { type: "array", items: { type: ["string", "number"] } },
              kind: {
                type: "string",
                enum: [
                  "invalid",
                  "missing",
                  "unknown_flag",
                  "not_applicable",
                  "source_conflict",
                  "unresolvable",
                ],
              },
              message: { type: "string" },
            },
            required: ["path", "kind", "message"],
            additionalProperties: false,
          },
        },
      },
      CONFIRMATION_REQUIRED: { exitCodes: [2], details: null },
      OUTPUT_LIMIT_EXCEEDED: {
        exitCodes: [2],
        details: expect.objectContaining({ required: ["size", "limit", "envelope"] }) as unknown,
      },
      AUTH_REQUIRED: { exitCodes: [3], details: null },
      PERMISSION_DENIED: { exitCodes: [3], details: null },
      RATE_LIMITED: {
        exitCodes: [4],
        details: expect.objectContaining({
          properties: { retryAfterMs: { type: ["number", "null"] } },
        }) as unknown,
      },
      UNAVAILABLE: {
        exitCodes: [4],
        details: expect.objectContaining({
          properties: { cause: { type: "string", enum: ["timeout", "network", "upstream"] } },
        }) as unknown,
      },
      DEADLINE_EXCEEDED: {
        exitCodes: [4],
        details: {
          $schema: DRAFT,
          type: "object",
          properties: { timeoutMs: { type: "number" } },
          required: ["timeoutMs"],
          additionalProperties: false,
        },
      },
      CANCELLED: {
        exitCodes: [130, 143],
        details: {
          $schema: DRAFT,
          type: "object",
          properties: { signal: { type: "string", enum: ["SIGINT", "SIGTERM"] } },
          required: ["signal"],
          additionalProperties: false,
        },
      },
      STDOUT_CLOSED: { exitCodes: [141], details: null },
      INTERNAL: { exitCodes: [5], details: null },
      ARTIFACT_WRITE_FAILED: { exitCodes: [5], details: null },
    });
  });

  test("an unknown path is UNKNOWN_COMMAND", async () => {
    const result = await testCli(cli, { packageRoot: FULL }).run([
      "issue",
      "label",
      "rm",
      "--schema",
    ]);

    expect(result).toMatchObject({
      exitCode: 2,
      envelope: { error: { code: "UNKNOWN_COMMAND", message: "Unknown command 'issue label rm'" } },
    });
  });
});
