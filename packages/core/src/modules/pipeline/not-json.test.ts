import { z } from "zod";
import { describe, expect, test } from "vitest";

import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { cliWith, commandOf, WRITE } from "./tests/command.ts";
import { terminal } from "./tests/interrupting.ts";

const output = z.unknown();
const total = () => ({ total: 1n });
const NOT_JSON = new TypeError("Do not know how to serialize a BigInt");

describe("a result that JSON cannot carry", () => {
  test.each<[string, LoadedCommand, readonly string[], string]>([
    ["a write", commandOf(total, { output, execution: WRITE }), [], "applied"],
    ["a read", commandOf(total, { output }), [], "not_applied"],
    [
      "a plan",
      commandOf(() => ({}), { output, execution: WRITE, planOutput: output, plan: total }),
      ["--dry-run"],
      "not_applied",
    ],
  ])("is INTERNAL for %s, with what is known of the change", async (_, command, argv, outcome) => {
    const result = await testCli(cliWith(command)).run(["cmd", ...argv]);

    expect(result).toMatchObject({
      exitCode: 5,
      stdout: "",
      envelope: { ok: false, error: { code: "INTERNAL", outcome } },
    });
    expect(result.thrown).toEqual(NOT_JSON);
  });

  test("is printed by --debug, before the Envelope", async () => {
    const { stderr } = await testCli(cliWith(commandOf(total, { output }))).run(["cmd", "--debug"]);

    expect(stderr).toMatch(
      /^TypeError: Do not know how to serialize a BigInt\n[^]*\n\{"ok":false/v,
    );
  });

  test("is CANCELLED after an Interrupt, with what is known of the change", async () => {
    const { interrupts, send } = terminal();
    const interrupted = () => {
      send("SIGINT");
      return total();
    };
    const command = commandOf(interrupted, { output, execution: WRITE });

    const result = await testCli(cliWith(command)).run(["cmd"], { interrupts });

    expect(result).toMatchObject({
      exitCode: 130,
      envelope: { ok: false, error: { code: "CANCELLED", outcome: "applied" } },
    });
    expect(result.thrown).toEqual(NOT_JSON);
  });
});

test("a result is asked for its JSON only once, so one that can give it once succeeds", async () => {
  const rows = [["first"]];
  const cursor = {
    toJSON: () => {
      const row = rows.shift();
      if (row === undefined) throw new Error("the cursor is read");
      return row;
    },
  };
  const command = commandOf(() => cursor, { output });

  const result = await testCli(cliWith(command)).run(["cmd"]);

  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ ok: true, data: ["first"] });
});
