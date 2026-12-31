import { z } from "zod";

const ASYNC_PARSE =
  "A schema returned a Promise where it is parsed synchronously. Make every .refine() and .transform() in it synchronous, and check in the handler what has to wait";

/** What code threw, in words that say what to change when it is Zod that met an asynchronous check. */
export function withoutAsyncParse(thrown: unknown): unknown {
  return thrown instanceof z.core.$ZodAsyncError
    ? new TypeError(ASYNC_PARSE, { cause: thrown })
    : thrown;
}
