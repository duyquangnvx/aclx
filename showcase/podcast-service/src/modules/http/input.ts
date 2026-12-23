import { z } from "zod";

import { problem, type Reply } from "./reply.ts";

const INVALID = 400;

/** A value the client named, or the Reply that says why it cannot be used. */
export type Checked<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reply: Reply };

function check<T>(schema: z.ZodType<T>, value: unknown): Checked<T> {
  const parsed = schema.safeParse(value);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, reply: problem(INVALID, z.prettifyError(parsed.error)) };
}

function parseJson(text: string): Checked<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { ok: false, reply: problem(INVALID, "The body is not JSON.") };
  }
}

export function readQuery<T>(schema: z.ZodType<T>, query: URLSearchParams): Checked<T> {
  return check(schema, Object.fromEntries(query));
}

export function readJson<T>(schema: z.ZodType<T>, body: Uint8Array): Checked<T> {
  const parsed = parseJson(Buffer.from(body).toString());
  return parsed.ok ? check(schema, parsed.value) : parsed;
}
