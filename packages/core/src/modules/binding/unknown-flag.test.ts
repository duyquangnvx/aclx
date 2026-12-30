import { describe, expect, test } from "vitest";
import { z } from "zod";

import { collection, defineCli, defineCommand, page } from "../../index.ts";
import { testCli } from "../../testing.ts";

const list = defineCommand({
  description: "List the episodes",
  input: { status: z.string().optional(), hidden: z.boolean().optional() },
  output: collection(z.object({ id: z.string() }), {
    pagination: { defaultLimit: 1, maxLimit: 2 },
  }),
  execution: { effect: "read" },
  run: () => page([], { nextCursor: null }),
});

const lock = defineCommand({
  description: "Lock an episode",
  input: { password: z.string().optional() },
  output: z.null(),
  execution: { effect: "write", idempotency: "natural" },
  cli: { secret: ["password"] },
  run: () => null,
});

const cli = defineCli({
  name: "fixture",
  commands: {
    list: async () => ({ input: list.input, default: list }),
    lock: async () => ({ input: lock.input, default: lock }),
  },
});

async function firstIssue(argv: readonly string[]): Promise<unknown> {
  const { envelope } = await testCli(cli).run(argv);
  if (envelope?.ok !== false || envelope.error.code !== "INVALID_INPUT") return envelope;
  return envelope.error.issues[0];
}

describe("an unknown flag names the closest one", () => {
  test.each([
    ["of the command", ["list", "--staus", "draft"], "--staus", "--status"],
    ["that turns a boolean off", ["list", "--no-hiden"], "--no-hiden", "--no-hidden"],
    ["of the framework", ["list", "--limt", "1"], "--limt", "--limit"],
    ["of Discovery", ["list", "--hepl"], "--hepl", "--help"],
    ["that takes a secret", ["lock", "--pasword=hunter2"], "--pasword", "--password-file"],
  ])("%s", async (_, argv, given, meant) => {
    expect(await firstIssue(argv)).toEqual({
      path: [],
      kind: "unknown_flag",
      message: `Unknown flag '${given}'; did you mean '${meant}'?`,
    });
  });

  test.each([
    ["is far from every flag", ["list", "--author", "ana"], "--author"],
    ["is close only to a flag that does not apply to the command", ["lock", "--limt"], "--limt"],
    ["shares too little with a short one", ["lock", "--as"], "--as"],
  ])("but not when it %s", async (_, argv, given) => {
    expect(await firstIssue(argv)).toEqual({
      path: [],
      kind: "unknown_flag",
      message: `Unknown flag '${given}'`,
    });
  });
});
