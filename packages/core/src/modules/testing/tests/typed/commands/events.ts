import { z } from "zod";

import { collection, defineCommand, page } from "../../../../../index.ts";

const EVENTS = [
  { id: 1, title: "one" },
  { id: 2, title: "two" },
  { id: 3, title: "three" },
];

export const input = {};

export default defineCommand({
  description: "List events, one page at a time",
  input,
  output: collection(z.object({ id: z.number(), title: z.string() }), {
    pagination: { defaultLimit: 2, maxLimit: 10 },
  }),
  execution: { effect: "read" },
  run: ({ paging }) => {
    const start = Number(paging.cursor ?? "0");
    const end = start + paging.limit;
    return page(EVENTS.slice(start, end), {
      nextCursor: end < EVENTS.length ? String(end) : null,
    });
  },
});
