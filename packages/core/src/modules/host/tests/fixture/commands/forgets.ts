import process from "node:process";

import { z } from "zod";

import { collection, defineCommand, page } from "../../../../../index.ts";

export const input = {};

export default defineCommand({
  input,
  description: "Leave a failed promise behind on the first page",
  output: collection(z.object({ id: z.string() }), {
    fields: { default: ["id"] },
    pagination: { defaultLimit: 1, maxLimit: 1 },
  }),
  execution: { effect: "read" },
  run: ({ paging: { cursor } }) => {
    if (cursor === undefined) {
      void Promise.reject(new Error("failed on the first page"));
      return page([{ id: "first" }], { nextCursor: "second" });
    }
    process.stderr.write("asked for a second page\n");
    return page([{ id: "second" }], { nextCursor: null });
  },
});
