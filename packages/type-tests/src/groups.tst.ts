import { defineCli, defineCommand, defineGroup } from "@aclx/core";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

const command = defineCommand({
  description: "Do nothing",
  output: z.null(),
  execution: { effect: "read" },
  run: () => null,
});

const load = async () => ({ input: command.input, default: command });

describe("defineGroup", () => {
  test("nests in defineCli and in other groups", () => {
    expect(defineCli).type.toBeCallableWith({
      name: "demo",
      commands: {
        issue: defineGroup({
          description: "Issues",
          commands: {
            close: load,
            label: defineGroup({ description: "Labels", commands: { add: load } }),
          },
        }),
      },
    });
  });

  test("a plain object is not a group", () => {
    expect(defineCli).type.not.toBeCallableWith({
      name: "demo",
      commands: { issue: { close: load } },
    });
  });

  test("checks the names of its commands, but keeps 'self' reserved only at the root", () => {
    expect(defineGroup({ description: "Issues", commands: { closeAll: load } })).type.toRaiseError(
      "Command name 'closeAll' must be lower-case kebab",
    );
    expect(defineGroup).type.toBeCallableWith({ description: "Issues", commands: { self: load } });
    expect(defineCli).type.not.toBeCallableWith({
      name: "demo",
      commands: { self: defineGroup({ description: "Mine", commands: { add: load } }) },
    });
  });

  test("requires every command module in it to export input, naming the full Command path", () => {
    expect(
      defineCli({
        name: "demo",
        commands: {
          issue: defineGroup({
            description: "Issues",
            commands: { close: async () => ({ default: command }) },
          }),
        },
      }),
    ).type.toRaiseError(
      "Command 'issue close' must export const input and pass that same object to defineCommand",
    );
  });

  test("needs a description", () => {
    expect(defineGroup).type.not.toBeCallableWith({ commands: { close: load } });
  });
});
