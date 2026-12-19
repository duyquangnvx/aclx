import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = {};

export default defineCommand({
  input,
  description: "Log to the console before returning",
  output: z.object({ message: z.string() }),
  execution: { effect: "read" },
  run: () => {
    // oxlint-disable-next-line no-console -- The fixture writes Stray output on purpose.
    console.log("noise");
    return { message: "hello" };
  },
});
