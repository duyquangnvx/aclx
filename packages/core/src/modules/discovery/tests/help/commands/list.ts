import { z } from "zod";

import { collection, defineCommand, page } from "../../../../../index.ts";

export const input = {};

export default defineCommand({
  input,
  description: "List issues",
  output: collection(z.object({ id: z.string(), title: z.string() }), {
    fields: { default: ["id"] },
    pagination: { defaultLimit: 20, maxLimit: 100 },
  }),
  execution: { effect: "read" },
  run: () => page([], { nextCursor: null }),
});
