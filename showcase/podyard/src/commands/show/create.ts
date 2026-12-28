import { defineCommand, next } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { ifNotThere } from "../service-failure.ts";
import { showSchema } from "./show.ts";

export const input = {
  title: z.string().min(1).describe("The name of the Show; other Shows may have the same one"),
  description: z.string().describe("What the Show is about"),
};

export default defineCommand({
  description: "Create a Show for Episodes to be published to",
  input,
  output: showSchema,
  execution: { effect: "write", idempotency: "none" },
  cli: { file: ["description"] },
  examples: [
    {
      description: "Create a Show with a short description",
      input: { title: "Tide Tables", description: "Life by the sea" },
    },
  ],
  errors: [...HTTP_ERRORS],
  run: async ({ input: { title, description }, deps: { service } }) => {
    const created = await service.write({
      method: "POST",
      path: ["shows"],
      body: { title, description },
      reply: showSchema,
    });
    if (created.ok) return created.value;
    if (created.outcome === "not_applied") return httpFail(created);
    const message = [
      `The Show ${JSON.stringify(title)} may or may not have been created.`,
      "Look it up; createdAt tells it from an older one with the same title.",
      ifNotThere(created, "create it again"),
      created.message,
    ].join(" ");
    return httpFail(created, { message, command: next("show get", { show: title }) });
  },
});
