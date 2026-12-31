import { z } from "zod";
import { describe, expect, test } from "vitest";

import { collection, page } from "../../index.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { testCli } from "../../testing.ts";
import { cliWith, commandOf, WRITE } from "./tests/command.ts";
import { terminal } from "./tests/interrupting.ts";

const THROWN = new Error("the schema is broken");

const broken = z.object({
  n: z.number().refine(() => {
    throw THROWN;
  }),
});

const one = () => ({ n: 1 });
const list = () => page([one()]);
const paged = { pagination: { defaultLimit: 1, maxLimit: 1 } };

describe("a schema that throws after the handler returned", () => {
  test.each<[string, LoadedCommand, readonly string[], string]>([
    ["output of a write", commandOf(one, { output: broken, execution: WRITE }), [], "applied"],
    ["output of a read", commandOf(one, { output: broken }), [], "not_applied"],
    [
      "the item schema of a Collection",
      commandOf(list, { output: collection(broken) }),
      [],
      "not_applied",
    ],
    [
      "the item schema of every page on stdout",
      commandOf(list, { output: collection(broken, paged) }),
      ["--all", "--output", "-"],
      "not_applied",
    ],
  ])("is INTERNAL in %s, with what is known of the change", async (_, command, argv, outcome) => {
    const result = await testCli(cliWith(command)).run(["cmd", ...argv]);

    expect(result).toMatchObject({
      exitCode: 5,
      stdout: "",
      envelope: { ok: false, error: { code: "INTERNAL", outcome } },
    });
    expect(result.thrown).toBe(THROWN);
  });

  test("is CANCELLED after an Interrupt, with what is known of the change", async () => {
    const { interrupts, send } = terminal();
    const interrupted = () => {
      send("SIGINT");
      return one();
    };
    const command = commandOf(interrupted, { output: broken, execution: WRITE });

    const result = await testCli(cliWith(command)).run(["cmd"], { interrupts });

    expect(result).toMatchObject({
      exitCode: 130,
      envelope: { ok: false, error: { code: "CANCELLED", outcome: "applied" } },
    });
    expect(result.thrown).toBe(THROWN);
  });

  test.each([[["--dry-run"]], [[]]])(
    "is INTERNAL in planOutput with nothing applied, and run is not called, on %j",
    async (argv) => {
      const ran: string[] = [];
      const command = commandOf(
        () => {
          ran.push("run");
          return { done: true };
        },
        { execution: WRITE, planOutput: broken, plan: one },
      );

      const result = await testCli(cliWith(command)).run(["cmd", ...argv]);

      expect(result).toMatchObject({
        exitCode: 5,
        stdout: "",
        envelope: { ok: false, error: { code: "INTERNAL", outcome: "not_applied" } },
      });
      expect(result.thrown).toBe(THROWN);
      expect(ran).toEqual([]);
    },
  );
});
