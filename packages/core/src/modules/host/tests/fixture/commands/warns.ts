import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

export const input = {};

export default defineCommand({
  input,
  description: "Return with a warning",
  output: z.object({ message: z.string() }),
  execution: { effect: "read" },
  run: ({ warn }) => {
    warn("the greeting is old");
    return { message: "hello" };
  },
});
