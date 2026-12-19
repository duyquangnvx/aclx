import { z } from "zod";

import { defineCommand } from "../../../../../index.ts";

function explode(): void {
  throw new Error("load failed with token s3cret");
}

explode();

export const input = {};

export default defineCommand({
  input,
  description: "Fail to load",
  output: z.object({}),
  execution: { effect: "read" },
  run: () => ({}),
});
