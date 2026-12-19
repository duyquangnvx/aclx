import { ZodError } from "zod";
import { beforeEach, describe, expect, test } from "vitest";

import { testCli } from "../../testing.ts";
import { cli, loaded } from "./tests/cli.ts";
import { secret } from "./tests/commands/throws.ts";

const FIRST_RUN_ID = "019b76da-a800-7000-8000-000000000000";
const FIRST_META = { runId: FIRST_RUN_ID, durationMs: 0, warnings: [] };

beforeEach(() => {
  loaded.length = 0;
});

describe("a read command with a Value output", () => {
  test("writes one success Envelope line to stdout and exits 0", async () => {
    const result = await testCli(cli).run(["greet"]);

    expect(result).toEqual({
      exitCode: 0,
      artifacts: [],
      stdout: `{"ok":true,"data":{"message":"hello"},"meta":{"runId":"${FIRST_RUN_ID}","durationMs":0,"warnings":[]}}\n`,
      stderr: "",
      envelope: { ok: true, data: { message: "hello" }, meta: FIRST_META },
    });
  });

  test("loads only the requested command", async () => {
    expect(loaded).toEqual([]);

    await testCli(cli).run(["greet"]);

    expect(loaded).toEqual(["greet"]);
  });

  test("gives every Run of a client its own runId", async () => {
    const client = testCli(cli);
    await client.run(["greet"]);
    const second = await client.run(["greet"]);

    expect(second.envelope).toMatchObject({
      meta: { runId: "019b76da-a800-7000-8000-000000000001" },
    });
  });
});

describe("an unexpected error", () => {
  const internal = {
    ok: false,
    error: {
      code: "INTERNAL",
      message: "Unexpected error in throws",
      outcome: "not_applied",
      recovery: { strategy: "none" },
    },
    meta: FIRST_META,
  };

  test("from a throwing handler is INTERNAL on stderr, exit 5, without its message", async () => {
    const result = await testCli(cli).run(["throws"]);

    expect(result).toEqual({
      exitCode: 5,
      artifacts: [],
      stdout: "",
      stderr: `{"ok":false,"error":{"code":"INTERNAL","message":"Unexpected error in throws","outcome":"not_applied","recovery":{"strategy":"none"}},"meta":{"runId":"${FIRST_RUN_ID}","durationMs":0,"warnings":[]}}\n`,
      envelope: internal,
      thrown: secret,
    });
  });

  test("from output that breaks the declared schema is INTERNAL with the validation error", async () => {
    const result = await testCli(cli).run(["mistyped"]);

    expect(result).toMatchObject({
      exitCode: 5,
      stdout: "",
      envelope: {
        ...internal,
        error: { ...internal.error, message: "Unexpected error in mistyped" },
      },
    });
    expect(result.stderr.split("\n")).toHaveLength(2);
    expect(result.thrown).toBeInstanceOf(ZodError);
  });
});

describe("an unknown Command path", () => {
  test("is UNKNOWN_COMMAND with did-you-mean candidates, exit 2", async () => {
    const result = await testCli(cli).run(["gret"]);

    expect(result).toEqual({
      exitCode: 2,
      artifacts: [],
      stdout: "",
      stderr: `{"ok":false,"error":{"code":"UNKNOWN_COMMAND","message":"Unknown command 'gret'","outcome":"not_started","recovery":{"strategy":"correct_input"},"details":{"candidates":["greet"]}},"meta":{"runId":"${FIRST_RUN_ID}","durationMs":0,"warnings":[]}}\n`,
      envelope: {
        ok: false,
        error: {
          code: "UNKNOWN_COMMAND",
          message: "Unknown command 'gret'",
          outcome: "not_started",
          recovery: { strategy: "correct_input" },
          details: { candidates: ["greet"] },
        },
        meta: FIRST_META,
      },
    });
    expect(loaded).toEqual([]);
  });

  test("offers no candidate for a name far from every command", async () => {
    const result = await testCli(cli).run(["deploy"]);

    expect(result.envelope).toMatchObject({
      ok: false,
      error: { code: "UNKNOWN_COMMAND", details: { candidates: [] } },
    });
  });

  test("with no command given lists every command", async () => {
    const result = await testCli(cli).run([]);

    expect(result).toMatchObject({
      exitCode: 2,
      envelope: {
        ok: false,
        error: {
          code: "UNKNOWN_COMMAND",
          message: "Expected a command",
          details: { candidates: ["greet", "mistyped", "throws"] },
        },
      },
    });
  });

  test("never matches an inherited property name", async () => {
    const result = await testCli(cli).run(["toString"]);

    expect(result).toMatchObject({ exitCode: 2, envelope: { error: { code: "UNKNOWN_COMMAND" } } });
  });
});
