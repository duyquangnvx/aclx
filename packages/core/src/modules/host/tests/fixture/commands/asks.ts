import { z } from "zod";

import { createHttpClient, HTTP_ERRORS, httpFail } from "../../../../../http.ts";
import { defineCommand } from "../../../../../index.ts";

export const input = {};

export default defineCommand({
  input,
  description: "Ask a service that is not there",
  output: z.null(),
  execution: { effect: "read" },
  errors: [...HTTP_ERRORS],
  run: async ({ signal }) => {
    const service = createHttpClient({
      service: "the Podcast service",
      url: "http://127.0.0.1:1",
      timeoutMs: 1000,
      signal,
    });
    const answered = await service.read({ path: ["status"], reply: z.null() });
    return answered.ok ? answered.value : httpFail(answered);
  },
});
