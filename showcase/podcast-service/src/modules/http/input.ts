import { MIMEType } from "node:util";

import { z } from "zod";

import { problem, type Reply } from "./reply.ts";

const INVALID = 400;
const UNSUPPORTED_MEDIA_TYPE = 415;
const FORM = "multipart/form-data";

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

function parseJson(text: string, source: string): Checked<unknown> {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { ok: false, reply: problem(INVALID, `The ${source} is not JSON.`) };
  }
}

export function mediaTypeOf(contentType: string | undefined): string | null {
  try {
    return new MIMEType(contentType ?? "").essence;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return null;
  }
}

async function parseForm(contentType: string, body: Uint8Array): Promise<Checked<unknown>> {
  try {
    const headers = { "content-type": contentType };
    const form = await new Response(Buffer.from(body), { headers }).formData();
    return { ok: true, value: Object.fromEntries(form) };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return { ok: false, reply: problem(INVALID, `The body is not valid ${FORM}.`) };
  }
}

export function readQuery<T>(schema: z.ZodType<T>, query: URLSearchParams): Checked<T> {
  return check(schema, Object.fromEntries(query));
}

export function readJson<T>(schema: z.ZodType<T>, bytes: Uint8Array, source = "body"): Checked<T> {
  const parsed = parseJson(Buffer.from(bytes).toString(), source);
  return parsed.ok ? check(schema, parsed.value) : parsed;
}

export async function readForm<T>(
  schema: z.ZodType<T>,
  contentType: string | undefined,
  body: Uint8Array,
): Promise<Checked<T>> {
  if (contentType === undefined || mediaTypeOf(contentType) !== FORM) {
    return { ok: false, reply: problem(UNSUPPORTED_MEDIA_TYPE, `Send the body as ${FORM}.`) };
  }
  const form = await parseForm(contentType, body);
  return form.ok ? check(schema, form.value) : form;
}

/** A file by the name its messages use, and the media types it may have. */
export interface MediaKind {
  readonly name: string;
  readonly accepted: readonly string[];
}

export function readMedia(
  { name, accepted }: MediaKind,
  contentType: string | undefined,
  body: Uint8Array,
): Checked<Uint8Array> {
  if (!accepted.includes(mediaTypeOf(contentType) ?? "")) {
    const detail = `Send the ${name} as ${accepted.join(" or ")}.`;
    return { ok: false, reply: problem(UNSUPPORTED_MEDIA_TYPE, detail) };
  }
  return body.length > 0
    ? { ok: true, value: body }
    : { ok: false, reply: problem(INVALID, `The ${name} is empty.`) };
}
