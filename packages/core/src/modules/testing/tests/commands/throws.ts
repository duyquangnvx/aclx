import { z } from "zod";

import { defineCommand } from "../../../../index.ts";

export const secret = new Error("database password is hunter2");

export default defineCommand({
  description: "Throw from the handler",
  output: z.object({}),
  execution: { effect: "read" },
  run: () => {
    throw secret;
  },
});
