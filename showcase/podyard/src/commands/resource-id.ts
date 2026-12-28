import { z } from "zod";

/**
 * An ID as one segment of a request's path. A URL drops the segments `.` and `..` (RFC 3986, section 5.2.4), and half
 * of a surrogate pair has no UTF-8 form.
 */
export const resourceIdSchema = z
  .string()
  .regex(
    /^(?!\.{1,2}$)\P{Surrogate}+$/u,
    "Expected an ID that the Podcast service gave, such as one from a list",
  )
  .brand<"ResourceId">();

export type ResourceId = z.infer<typeof resourceIdSchema>;
