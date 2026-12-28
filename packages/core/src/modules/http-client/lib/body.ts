import { randomUUID } from "node:crypto";

import { type Content, contentOf, type Part } from "../../exchange/content.ts";

type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [name: string]: Json | undefined };

type Raw = Uint8Array | Blob | FormData;

type AnyFunction = (...args: never) => unknown;

type IsPlain<B extends object> = [keyof B] extends [never]
  ? false
  : true extends { [K in keyof B]: B[K] extends AnyFunction ? true : false }[keyof B]
    ? false
    : true;

type AsJson<B> = B extends Json
  ? B
  : B extends readonly unknown[]
    ? { readonly [K in keyof B]: AsJson<B[K]> }
    : B extends object
      ? IsPlain<B> extends true
        ? { readonly [K in keyof B]: AsJson<Exclude<B[K], undefined>> | Extract<B[K], undefined> }
        : Json
      : Json;

/** What a request sends: an object or an array as JSON, without its members that are undefined, bytes as they are, or a Blob or a form (`multipart/form-data`), whose files are read while they are sent. It is a type of the body itself, since an interface fits no type with an index signature. */
export type RequestBody<B extends object> = B &
  ([keyof B] extends [never] ? Raw | Extract<Json, object> : B extends Raw ? B : AsJson<B>);

/** A body ready to be sent, as often as needed. The client's own headers may replace its `usualType` and not its `ownType`. */
export type EncodedBody = Content & {
  readonly usualType?: string;
  readonly ownType?: string;
};

const LINE_BREAK = /\r\n|\r|\n/gu;

function withoutBreaks(name: string): string {
  return name.replaceAll("\r", "%0D").replaceAll("\n", "%0A").replaceAll('"', "%22");
}

function encodedForm(form: FormData): EncodedBody {
  const boundary = `aclx-${randomUUID()}`;
  const encoder = new TextEncoder();
  const parts = [...form.entries()].flatMap(([name, value]): readonly Part[] => {
    const field = withoutBreaks(name.replaceAll(LINE_BREAK, "\r\n"));
    const start = `--${boundary}\r\nContent-Disposition: form-data; name="${field}"`;
    if (typeof value === "string") {
      return [encoder.encode(`${start}\r\n\r\n${value.replaceAll(LINE_BREAK, "\r\n")}\r\n`)];
    }
    const type = value.type === "" ? "application/octet-stream" : value.type;
    const file = `; filename="${withoutBreaks(value.name)}"\r\nContent-Type: ${type}\r\n\r\n`;
    return [encoder.encode(`${start}${file}`), value, encoder.encode("\r\n")];
  });
  return {
    ...contentOf([...parts, encoder.encode(`--${boundary}--\r\n`)]),
    ownType: `multipart/form-data; boundary=${boundary}`,
  };
}

export function encodedBody(body: object): EncodedBody {
  if (body instanceof FormData) return encodedForm(body);
  if (body instanceof Blob) {
    const content = contentOf([body]);
    return body.type === "" ? content : { ...content, ownType: body.type };
  }
  if (body instanceof Uint8Array) return contentOf([body]);
  const json = new TextEncoder().encode(JSON.stringify(body));
  return { ...contentOf([json]), usualType: "application/json" };
}
