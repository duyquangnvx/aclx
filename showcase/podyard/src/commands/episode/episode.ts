import { z } from "zod";

export const episodeSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  status: z.enum(["draft", "published"]),
  showId: z.string().nullable(),
  hasCover: z.boolean(),
  audioStatus: z.enum(["processing", "ready"]),
  createdAt: z.iso.datetime().describe("When the audio was uploaded, in UTC"),
});

export type Episode = z.infer<typeof episodeSchema>;
