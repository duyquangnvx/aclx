import { z } from "zod";

export const settings = { url: z.url().describe("The tracker's URL") };
