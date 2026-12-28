import { z } from "zod";

import { defineCommand, fail } from "../../../../../index.ts";
import { suggestion } from "../../../../envelope/suggestion.ts";

export const input = { title: z.string(), as: z.enum(["next", "issue"]) };

export default defineCommand({
  description: "Fail with the title in the suggested command or in an issue",
  input,
  output: z.null(),
  execution: { effect: "read" },
  cli: { positional: ["title", "as"] },
  errors: ["NOT_FOUND"],
  run: ({ input: { title, as } }) =>
    as === "next"
      ? fail("NOT_FOUND", { command: suggestion("echo", { title }) })
      : fail("INVALID_INPUT", { issues: [{ path: ["title"], message: `${title} is taken` }] }),
});
