import { z } from "zod";

import { collection, defineCommand, page } from "../../../../../index.ts";

export default defineCommand({
  description: "List issues",
  output: collection(z.object({ id: z.string(), title: z.string() }), {
    fields: { default: ["id"] },
    pagination: { defaultLimit: 20, maxLimit: 100 },
  }),
  execution: { effect: "read" },
  run: () => page([], { nextCursor: null }),
});
