import { z } from "zod";

export const DEFAULT_TIMEOUT_MS = 25_000;
const MAX_TIMEOUT_MS = 120_000;

export const settings = {
  url: z
    .url({ protocol: /^https?$/u, error: "Expected an http or https URL" })
    .transform((text) => {
      const { origin, pathname } = new URL(text);
      return `${origin}${pathname.replace(/\/+$/u, "")}`;
    })
    .describe("The Podcast service's URL, such as https://podcasts.example.com"),
  timeoutMs: z
    .number()
    .int()
    .min(1)
    .max(MAX_TIMEOUT_MS)
    .default(DEFAULT_TIMEOUT_MS)
    .describe(
      `How long to wait for a reply, in milliseconds from 1 to ${MAX_TIMEOUT_MS}; ${DEFAULT_TIMEOUT_MS} when unset`,
    ),
};
