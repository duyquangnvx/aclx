import { Buffer } from "node:buffer";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { ReadableStream } from "node:stream/web";

import { z } from "zod";

import { type FileRef, isAbsolutePath, type WritableContent } from "../workspace/workspace.ts";
import { assertSafeName, type SafeName } from "./lib/names.ts";

/** Bytes a handler returns through `content.base64` or `content.bytes`, with an optional media type and Artifact name. */
export class PreparedContent {
  readonly bytes: Uint8Array;
  readonly mimeType: string | undefined;
  readonly name: string | undefined;

  constructor(bytes: Uint8Array, options: ContentOptions<string>) {
    if (options.name !== undefined) assertSafeName(options.name, "content");
    this.bytes = bytes;
    this.mimeType = options.mimeType;
    this.name = options.name;
  }
}

export type ContentOptions<N extends string> = {
  readonly mimeType?: string;
  readonly name?: SafeName<N>;
};

/** What a handler may return for a `t.file()` field of its output. */
export type FileContent =
  | Uint8Array
  | Readable
  | ReadableStream<Uint8Array>
  | FileRef
  | PreparedContent;

/** An absolute path the framework issued, checked as a refined string so that JSON Schema can describe it. */
export const absolutePathSchema: z.ZodType<FileRef["path"], string> = z
  .string()
  .refine(isAbsolutePath);

export const fileRefSchema: z.ZodType<FileRef> = z.object({
  path: absolutePathSchema,
  mimeType: z.string(),
  size: z.number(),
});

export function isFileRef(value: unknown): value is FileRef {
  return fileRefSchema.safeParse(value).success;
}

/** The bytes of one Content value, a File reference's read from its file. */
export function writable(content: FileContent): WritableContent {
  if (isFileRef(content)) return createReadStream(content.path);
  if (content instanceof PreparedContent) return content.bytes;
  if (content instanceof ReadableStream) return Readable.fromWeb(content);
  return content;
}

export function isContent(value: unknown): value is FileContent {
  return (
    value instanceof Uint8Array ||
    value instanceof Readable ||
    value instanceof ReadableStream ||
    value instanceof PreparedContent ||
    isFileRef(value)
  );
}

function decodeBase64(text: string): Uint8Array {
  const bytes = Buffer.from(text, "base64");
  if (bytes.toString("base64") !== text) {
    throw new TypeError("content.base64() expected padded base64 text");
  }
  return bytes;
}

/** Content helpers for a Resource type output: explicit base64 text, or bytes with a chosen name. */
export const content: {
  readonly base64: <const N extends string = never>(
    text: string,
    options?: ContentOptions<N>,
  ) => PreparedContent;
  readonly bytes: <const N extends string = never>(
    bytes: Uint8Array,
    options?: ContentOptions<N>,
  ) => PreparedContent;
} = {
  base64: (text, options = {}) => new PreparedContent(decodeBase64(text), options),
  bytes: (bytes, options = {}) => new PreparedContent(bytes, options),
};
