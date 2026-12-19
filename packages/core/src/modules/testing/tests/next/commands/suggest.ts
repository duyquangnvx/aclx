import { z } from "zod";

import { defineCommand, fail, next } from "../../../../../index.ts";

export const input = {
  target: z.enum(["reopen", "quoted", "stdin", "elsewhere", "broken", "drift", "refined", "date"]),
  id: z.string().optional(),
};

const SUGGESTIONS = {
  reopen: (id: string) => next("reopen", { id }),
  quoted: () => next("reopen", { id: "it's $HOME" }),
  stdin: () => next("reopen", { id: "1234", note: null }),
  elsewhere: () => next("echo", { title: "x" }),
  broken: () => next("broken"),
  drift: () => next("drift", { id: "1234" }),
  refined: () => next("reopen", { id: "ab" }),
  date: () => next("schedule", { at: new Date(0) }),
} as const;

export default defineCommand({
  input,
  description: "Fail with the suggestion its input names",
  output: z.object({}),
  execution: { effect: "read" },
  errors: ["CONFLICT"],
  run: ({ input: { target, id = "42x" } }) =>
    fail("CONFLICT", { command: SUGGESTIONS[target](id) }),
});
