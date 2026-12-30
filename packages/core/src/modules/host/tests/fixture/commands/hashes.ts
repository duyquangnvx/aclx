import { pbkdf2 } from "node:crypto";
import { promisify } from "node:util";

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

const ROUNDS_THAT_TAKE_MINUTES = 2_000_000_000;

export const input = {};

export default defineCommand({
  input,
  description: "Hash for minutes in a thread of Node",
  output: z.object({ hash: z.string() }),
  execution: { effect: "read" },
  run: async () => {
    const hash = await promisify(pbkdf2)("text", "salt", ROUNDS_THAT_TAKE_MINUTES, 64, "sha512");
    return { hash: hash.toString("hex") };
  },
});
