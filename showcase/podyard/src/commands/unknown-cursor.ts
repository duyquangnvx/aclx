import { fail, type InvalidInput } from "@aclx/core";

/** Reports the cursor that the Podcast service refused with 400, as a list command does. */
export function unknownCursor(): InvalidInput<never, "cursor"> {
  return fail("INVALID_INPUT", {
    issues: [
      {
        flag: "cursor",
        message:
          "Expected the nextCursor of an earlier page of this list. Leave it out to start from the first page",
      },
    ],
  });
}
