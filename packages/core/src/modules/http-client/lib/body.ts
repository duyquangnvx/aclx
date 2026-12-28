type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [name: string]: Json | undefined };

/** A value that is sent as JSON, without its members that are undefined. It is an object or an array, so that a text that already holds JSON is a type error. */
export type RequestBody = Extract<Json, object>;

export type EncodedBody = { readonly mediaType: string; readonly content: Uint8Array };

export function encodedBody(body: RequestBody): EncodedBody {
  return {
    mediaType: "application/json",
    content: new TextEncoder().encode(JSON.stringify(body)),
  };
}
