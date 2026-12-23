import { z } from "zod";

export const showSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  followerCount: z.int(),
  createdAt: z.iso.datetime().describe("When the Show was created, in UTC"),
});

export type Show = z.infer<typeof showSchema>;
