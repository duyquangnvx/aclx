import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { ReadableStream } from "node:stream/web";

import { z } from "zod";

import type { FileRef } from "../../workspace/workspace.ts";
import {
  absolutePathSchema,
  type FileContent,
  isContent,
  isFileRef,
  PreparedContent,
} from "../content.ts";
import { defineType, type OpenedFile, type ResourceType } from "./define-type.ts";
import { type FileSource, fileSource, preparedName, PATH_WIRE } from "./file-type.ts";
import {
  IMAGE_FORMATS,
  type ImageFormat,
  type ImageHeader,
  type MediaTypeOf,
  type HeaderSource,
  readImageHeader,
} from "./image-header.ts";

/** What a handler receives for a `t.image()` input: a PNG, JPEG, GIF or WebP file, its media type, width and height read from its header. */
export interface ImageSource<M extends string = MediaTypeOf<ImageFormat>> extends FileSource {
  readonly mimeType: M;
  readonly width: number;
  readonly height: number;
}

/** The File reference of an image Artifact, with its width and height. */
export type ImageRef<M extends string = MediaTypeOf<ImageFormat>> = FileRef & {
  readonly mimeType: M;
  readonly width: number;
  readonly height: number;
};

type Accepted<M extends string> =
  | { readonly ok: true; readonly mimeType: M; readonly header: ImageHeader }
  | { readonly ok: false; readonly message: string };

type FormatInfo<M extends string> = { readonly mediaType: M; readonly label: string };

function anyOf(labels: readonly string[]): string {
  const allButLast = labels.slice(0, -1).join(", ");
  return [allButLast, ...labels.slice(-1)].filter((part) => part !== "").join(" or ");
}

function accept<M extends string>(
  formats: readonly FormatInfo<M>[],
  header: ImageHeader | null,
  where: string,
): Accepted<M> {
  const expected = `Expected a ${anyOf(formats.map(({ label }) => label))} image ${where}`;
  if (header === null) return { ok: false, message: expected };
  const got = IMAGE_FORMATS[header.format];
  const format = formats.find(({ mediaType }) => mediaType === got.mediaType);
  if (format === undefined) return { ok: false, message: `${expected}, got ${got.label}` };
  return { ok: true, mimeType: format.mediaType, header };
}

function whereOf(opened: OpenedFile): string {
  return opened.path === null ? "on stdin" : `at ${opened.path}`;
}

async function bytesOf(content: Exclude<FileContent, FileRef>): Promise<Uint8Array> {
  if (content instanceof PreparedContent) return content.bytes;
  if (content instanceof Readable || content instanceof ReadableStream) {
    return new Uint8Array(await buffer(content));
  }
  return content;
}

type ImageType<M extends string> = ResourceType<ImageSource<M>, FileContent, ImageRef<M>>;

function imageType<M extends string>(formats: readonly FormatInfo<M>[]): ImageType<M> {
  const sized = <T>(
    base: T,
    { mimeType, header }: { readonly mimeType: M; readonly header: ImageHeader },
  ) => ({
    ...base,
    mimeType,
    width: header.width,
    height: header.height,
  });
  const ensure = async (file: HeaderSource, where: string) => {
    const accepted = accept(formats, await readImageHeader(file), where);
    if (!accepted.ok) throw new TypeError(`t.image() output: ${accepted.message}`);
    return accepted;
  };
  return defineType({
    name: "image",
    input: {
      wire: PATH_WIRE,
      resolve: async (wire, io) => {
        const opened = await io.open(wire);
        if (!opened.ok) return opened;
        const { source } = opened;
        const accepted = accept(formats, await readImageHeader(source), whereOf(source));
        if (!accepted.ok) return accepted;
        return { ok: true, source: sized(fileSource(source, accepted.mimeType), accepted) };
      },
    },
    output: {
      accepts: isContent,
      reference: z.object({
        path: absolutePathSchema,
        mimeType: z.enum(formats.map(({ mediaType }) => mediaType)),
        size: z.number(),
        width: z.number(),
        height: z.number(),
      }),
      deliver: async (content, io) => {
        if (isFileRef(content)) {
          const opened = io.open(content);
          const accepted = await ensure(opened, whereOf(opened));
          return sized(await io.existing(content, { mimeType: accepted.mimeType }), accepted);
        }
        const bytes = await bytesOf(content);
        const accepted = await ensure(
          { read: async (position, length) => bytes.subarray(position, position + length) },
          "in the returned Content",
        );
        const ref = await io.write(bytes, {
          mimeType: accepted.mimeType,
          name: preparedName(content),
        });
        return sized(ref, accepted);
      },
    },
  });
}

export function image(options?: {
  readonly format?: undefined;
}): ImageType<MediaTypeOf<ImageFormat>>;
export function image<const F extends ImageFormat>(options: {
  readonly format: F | readonly [F, ...F[]];
}): ImageType<MediaTypeOf<F>>;
export function image<F extends ImageFormat>(
  options: { readonly format?: F | readonly [F, ...F[]] } = {},
): ImageType<MediaTypeOf<F>> | ImageType<MediaTypeOf<ImageFormat>> {
  const { format } = options;
  if (format === undefined) return imageType(Object.values(IMAGE_FORMATS));
  const formats: readonly F[] = typeof format === "string" ? [format] : format;
  if (formats.length === 0) {
    throw new TypeError("t.image() expected at least one format, got an empty list");
  }
  return imageType(formats.map((name) => IMAGE_FORMATS[name]));
}
