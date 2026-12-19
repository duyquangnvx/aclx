import { describe, expect, test } from "vitest";

import { testCli } from "../../testing.ts";
import { issues } from "./tests/next/cli.ts";

const RUN_ID = "019b76da-a800-7000-8000-000000000000";

async function suggesting(target: string) {
  return testCli(issues).run(["suggest", "--target", target]);
}

describe("a failure with a command from next()", () => {
  test("carries it as a Bash line and an argv starting with the binary's name", async () => {
    const result = await testCli(issues).run(["suggest", "--target", "reopen", "--id", "42x"]);

    expect(result.envelope).toEqual({
      ok: false,
      error: {
        code: "CONFLICT",
        message: "The request conflicts with the current state",
        outcome: "not_applied",
        recovery: {
          strategy: "reconcile",
          command: "issues reopen 42x",
          argv: ["issues", "reopen", "42x"],
        },
      },
      meta: { runId: RUN_ID, durationMs: 0, warnings: [] },
    });
  });

  test("quotes words Bash would expand or split", async () => {
    const { envelope } = await suggesting("quoted");

    expect(envelope).toMatchObject({
      error: {
        recovery: {
          command: String.raw`issues reopen 'it'\''s $HOME'`,
          argv: ["issues", "reopen", "it's $HOME"],
        },
      },
    });
  });

  test("reads an input with no argv form through --input - from a quoted heredoc, and carries it as stdin", async () => {
    const { envelope } = await suggesting("stdin");

    expect(envelope).toMatchObject({
      error: {
        recovery: {
          strategy: "reconcile",
          command: `issues reopen --input - <<'ACLX_INPUT'\n{"id":"1234","note":null}\nACLX_INPUT`,
          argv: ["issues", "reopen", "--input", "-"],
          stdin: { id: "1234", note: null },
        },
      },
    });
  });

  test("leaves stdin out when the command reads none", async () => {
    const { envelope } = await suggesting("reopen");

    expect(envelope?.ok === false && "stdin" in envelope.error.recovery).toBe(false);
  });

  test("can suggest the command itself", async () => {
    const { envelope } = await testCli(issues).run(["reopen", "open"]);

    expect(envelope).toMatchObject({
      error: { recovery: { command: "issues reopen other" } },
      meta: { warnings: [] },
    });
  });
});

describe("a suggestion the framework cannot render", () => {
  test.each([
    ["elsewhere", "Dropped the suggested command 'echo': it is not a command of issues"],
    ["broken", "Dropped the suggested command 'broken': its module could not be loaded"],
    [
      "drift",
      "Dropped the suggested command 'drift': its module's input export is not the input it passes to defineCommand",
    ],
    [
      "refined",
      "Dropped the suggested command 'reopen': the suggested input does not pass its input schema",
    ],
    [
      "date",
      "Dropped the suggested command 'schedule': the suggested input holds a value that is not JSON",
    ],
  ])(
    "(%s) keeps the failure's code and strategy, drops the command and warns",
    async (target, message) => {
      const result = await suggesting(target);

      expect(result).toMatchObject({
        exitCode: 1,
        envelope: {
          ok: false,
          error: {
            code: "CONFLICT",
            outcome: "not_applied",
            recovery: { strategy: "reconcile" },
          },
          meta: { warnings: [{ code: "NEXT_FAILED", message }] },
        },
      });
      expect(result.envelope?.ok === false && result.envelope.error.recovery).toEqual({
        strategy: "reconcile",
      });
      expect(result.stderr).not.toContain("s3cret");
    },
  );
});
