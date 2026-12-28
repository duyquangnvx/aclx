import { z } from "zod";

import type { LoadedCommand } from "../../../../definition/define.ts";

const AFTER_THE_RESULT_MS = 100;

export const input = { after: z.enum(["returns", "throws", "throws-late", "the-renewal"]) };

const depsSchema = z.object({
  url: z.string(),
  token: z.custom<() => Promise<string>>((value) => typeof value === "function"),
});

function throwUnrelated(): never {
  throw new Error("unrelated to the token");
}

const renews: LoadedCommand = {
  input,
  description:
    "Ask for a token that needs a renewal, then go on without it once that is under way, or after it",
  output: z.null(),
  execution: { effect: "write", idempotency: "none" },
  cli: { positional: ["after"] },
  auth: false,
  errors: [],
  run: async ({ input: given, deps }) => {
    const { after } = z.object(input).parse(given);
    const { url, token } = depsSchema.parse(deps);
    if (after === "the-renewal") {
      await token();
      return null;
    }
    void token();
    await fetch(`${url}/renewal-arrived`);
    if (after === "throws") setImmediate(throwUnrelated);
    if (after === "throws-late") setTimeout(throwUnrelated, AFTER_THE_RESULT_MS);
    return null;
  },
};

export default renews;
