import process from "node:process";

import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

const LINGER_MS = 200;

export const input = {};

export default defineCommand({
  input,
  description: "Return, and write to stdout a little later",
  output: z.null(),
  execution: { effect: "read" },
  run: () => {
    setTimeout(() => process.stdout.write("later\n"), LINGER_MS);
    return null;
  },
});
