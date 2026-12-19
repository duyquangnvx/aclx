import { z } from "zod";

import { defineCommand } from "../../../../index.ts";

export const secret = new Error("database password is hunter2");

export const input = {};

export default defineCommand({
  input,
  description: "Throw from the handler",
  output: z.object({}),
  execution: { effect: "read" },
  run: () => {
    throw secret;
  },
});
