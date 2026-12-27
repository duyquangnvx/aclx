import type { z } from "zod";

import { mediaTypeOf } from "../http/input.ts";
import { json, type Reply } from "../http/reply.ts";

/** The issuer of no service here, for the faults that name a wrong one. */
export const ANOTHER_ISSUER = "https://another-issuer.example";

const FORM = "application/x-www-form-urlencoded";

/** Parameters as OAuth reads them, or why they cannot be used. */
export type Parameters<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string };

function namesOf(error: z.ZodError): string {
  return error.issues.map(({ path }) => path.join(".")).join(", ");
}

/** Reads parameters by RFC 6749 section 3.1: an empty one counts as left out, and none may come twice. */
export function readParameters<T>(schema: z.ZodType<T>, given: URLSearchParams): Parameters<T> {
  const entries = [...given].filter(([, value]) => value !== "");
  const names = entries.map(([name]) => name);
  if (new Set(names).size < names.length) return { ok: false, reason: "A parameter comes twice." };
  const parsed = schema.safeParse(Object.fromEntries(entries));
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, reason: `Missing or not valid: ${namesOf(parsed.error)}.` };
}

export function formOf(contentType: string | undefined, body: Uint8Array): URLSearchParams {
  return new URLSearchParams(mediaTypeOf(contentType) === FORM ? Buffer.from(body).toString() : "");
}

export function unstored(status: number, value: unknown): Reply {
  const reply = json(status, value);
  return { ...reply, headers: { ...reply.headers, "cache-control": "no-store" } };
}

export function refusal(error: string, description: string): Reply {
  return unstored(400, { error, error_description: description });
}
