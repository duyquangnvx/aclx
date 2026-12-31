import { describe, expect, test } from "vitest";

import type { Cli } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { cliWith, commandOf, done, WRITE } from "./tests/command.ts";

const REFUSED = new Error("this object refuses to be read");

const strict = new Proxy(
  {},
  {
    get: (_, key) => {
      if (key === "then") return undefined;
      throw REFUSED;
    },
    has: () => {
      throw REFUSED;
    },
  },
);

const finished = () => ({ done: true });

describe("a value that throws when it is read", () => {
  test.each<[string, LoadedCommand, readonly string[], string]>([
    ["run", commandOf(() => strict, { execution: WRITE }), [], "unknown"],
    [
      "plan",
      commandOf(finished, { execution: WRITE, planOutput: done, plan: () => strict }),
      ["--dry-run"],
      "not_applied",
    ],
  ])("is INTERNAL when %s returns it", async (_, command, argv, outcome) => {
    const result = await testCli(cliWith(command)).run(["cmd", ...argv]);

    expect(result).toMatchObject({
      exitCode: 5,
      envelope: { ok: false, error: { code: "INTERNAL", outcome } },
    });
    expect(result.thrown).toBe(REFUSED);
  });

  test("is INTERNAL when the Dependencies factory returns it", async () => {
    const cli = cliWith(commandOf(finished), {
      deps: { load: async () => ({ default: () => strict }) },
    });

    const result = await testCli(cli).run(["cmd"]);

    expect(result).toMatchObject({
      exitCode: 5,
      envelope: { ok: false, error: { code: "INTERNAL", outcome: "not_started" } },
    });
    expect(result.thrown).toBe(REFUSED);
  });

  test("is a DISPOSE_FAILED warning when it is the disposal of the Dependencies", async () => {
    const deps = {
      get [Symbol.asyncDispose](): unknown {
        throw REFUSED;
      },
    };
    const rest: Partial<Cli> = { deps: { load: async () => ({ default: () => deps }) } };

    const result = await testCli(cliWith(commandOf(finished, { execution: WRITE }), rest)).run([
      "cmd",
    ]);

    expect(result).toMatchObject({
      exitCode: 0,
      envelope: {
        ok: true,
        data: { done: true },
        meta: {
          warnings: [{ code: "DISPOSE_FAILED", message: "Disposing the Dependencies failed" }],
        },
      },
    });
  });
});
