import { z } from "zod";
import { describe, expect, test } from "vitest";

import { defineCli, defineCommand } from "../../index.ts";

const command = defineCommand({
  description: "Do nothing",
  output: z.null(),
  execution: { effect: "read" },
  run: () => null,
});
const load = async () => ({ input: command.input, default: command });

describe("command names", () => {
  test.each(["list", "sync-all", "v2", "get-v2-item"])("accepts the kebab name '%s'", (name) => {
    expect(() => defineCli({ name: "fixture", commands: { [name]: load } })).not.toThrow();
  });

  test.each(["List", "sync_all", "syncAll", "-sync", "sync-", "sync--all", "2fa", ""])(
    "rejects '%s' at defineCli",
    (name) => {
      expect(() => defineCli({ name: "fixture", commands: { [name]: load } })).toThrow(
        `defineCli: command name '${name}' must be lower-case kebab`,
      );
    },
  );

  test("rejects the root name 'self', which the framework keeps for its commands", () => {
    expect(() =>
      // @ts-expect-error -- 'self' is a type error too.
      defineCli({ name: "fixture", commands: { self: load } }),
    ).toThrow("defineCli: command name 'self' is reserved for the framework's commands");
  });
});
