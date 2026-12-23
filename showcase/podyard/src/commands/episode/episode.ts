import { z } from "zod";

import { resourceIdSchema } from "../../modules/service-client/resource-id.ts";

export const episodeSchema = z.object({
  id: resourceIdSchema,
  title: z.string(),
  description: z.string(),
  status: z
    .enum(["draft", "published"])
    .describe("A draft is not in a Show yet; adding it to a Show publishes it"),
  showId: z.string().nullable().describe("The Show the Episode is in, or null for a draft"),
  hasCover: z.boolean(),
  audioStatus: z
    .enum(["processing", "ready"])
    .describe(
      "The audio is processing for a while after the upload; only the transcript waits for it",
    ),
  createdAt: z.iso.datetime().describe("When the audio was uploaded, in UTC"),
});

export type Episode = z.infer<typeof episodeSchema>;
