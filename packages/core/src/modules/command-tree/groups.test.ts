import { z } from "zod";
import { describe, expect, test } from "vitest";

import { defineCli, defineCommand, defineGroup } from "../../index.ts";
import { testCli } from "../../testing.ts";

const close = defineCommand({
  description: "Close an issue",
  input: { id: z.string() },
  output: z.object({ closed: z.string() }),
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  run: ({ input }) => ({ closed: input.id }),
});
const load = async () => ({ input: close.input, default: close });

const cli = defineCli({
  name: "fixture",
  commands: {
    issue: defineGroup({
      description: "Work with issues",
      commands: {
        close: load,
        label: defineGroup({ description: "Labels", commands: { add: load } }),
      },
    }),
    status: load,
  },
});

describe("groups", () => {
  test("run a leaf by its space-separated Command path", async () => {
    const result = await testCli(cli).run(["issue", "label", "add", "42"]);

    expect(result).toMatchObject({ exitCode: 0, envelope: { ok: true, data: { closed: "42" } } });
  });

  test("a group without a command is UNKNOWN_COMMAND listing its children's paths", async () => {
    const result = await testCli(cli).run(["issue"]);

    expect(result).toMatchObject({
      exitCode: 2,
      envelope: {
        error: {
          code: "UNKNOWN_COMMAND",
          message: "Expected a command after 'issue'",
          details: { candidates: ["issue close", "issue label"] },
        },
      },
    });
  });

  test("a mistyped word in a group suggests its sibling's full path", async () => {
    const result = await testCli(cli).run(["issue", "clse", "42"]);

    expect(result).toMatchObject({
      exitCode: 2,
      envelope: {
        error: {
          code: "UNKNOWN_COMMAND",
          message: "Unknown command 'issue clse'",
          details: { candidates: ["issue close"] },
        },
      },
    });
  });

  test("a plain object is not a group", () => {
    expect(() =>
      defineCli({
        name: "fixture",
        // @ts-expect-error -- A plain object is a type error too.
        commands: { issue: { close: load } },
      }),
    ).toThrow("defineCli: 'issue' must be a command loader or defineGroup(), got an object");
  });

  test("names are checked at every level, and 'self' is reserved only at the root", () => {
    expect(() =>
      defineCli({
        name: "fixture",
        commands: {
          // @ts-expect-error -- A name that is not kebab is a type error too.
          issue: defineGroup({ description: "Issues", commands: { closeAll: load } }),
        },
      }),
    ).toThrow("defineGroup: command name 'closeAll' must be lower-case kebab");
    expect(() =>
      defineCli({
        name: "fixture",
        commands: { issue: defineGroup({ description: "Issues", commands: { self: load } }) },
      }),
    ).not.toThrow();
  });
});
