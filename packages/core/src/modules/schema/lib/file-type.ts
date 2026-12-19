import { Readable } from "node:stream";
import { ReadableStream } from "node:stream/web";

import { z } from "zod";

import { mediaTypeOf, OCTET_STREAM } from "../../workspace/media-types.ts";
import type { FileRef, WritableContent } from "../../workspace/workspace.ts";
import {
  type FileContent,
  fileRefSchema,
  isContent,
  isFileRef,
  PreparedContent,
} from "../content.ts";
import {
  defineType,
  type OpenedFile,
  type ResourceType,
  type SourceBrand,
  sourceBrand,
} from "./define-type.ts";
import { assertSafeName, type SafeName } from "./names.ts";

/** What a handler receives for a `t.file()` input: the file the caller named, read only when asked. `path` is `null` for stdin. */
export interface FileSource extends SourceBrand {
  readonly path: string | null;
  readonly mimeType: string;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
}

export const PATH_WIRE: z.ZodType<string, string> = z.string().min(1);

export function fileSource(opened: OpenedFile, mimeType: string): FileSource {
  return {
    [sourceBrand]: true,
    path: opened.path,
    mimeType,
    bytes: async () => opened.bytes(),
    text: async () => new TextDecoder().decode(await opened.bytes()),
  };
}

function writable(content: Exclude<FileContent, FileRef>): WritableContent {
  if (content instanceof PreparedContent) return content.bytes;
  if (content instanceof ReadableStream) return Readable.fromWeb(content);
  return content;
}

export function preparedName(content: FileContent): string | undefined {
  return content instanceof PreparedContent ? content.name : undefined;
}

type FileOptions<N extends string> = {
  readonly mimeType?: string;
  readonly name?: SafeName<N>;
};

export function file<const N extends string = never>(
  options: FileOptions<N> = {},
): ResourceType<FileSource, FileContent, FileRef> {
  const { name, mimeType } = options;
  if (name !== undefined) assertSafeName(name, "t.file()");
  return defineType({
    name: "file",
    input: {
      wire: PATH_WIRE,
      resolve: async (wire, io) => {
        const opened = await io.open(wire);
        if (!opened.ok) return opened;
        const { source } = opened;
        const type = source.path === null ? OCTET_STREAM : mediaTypeOf(source.path);
        return { ok: true, source: fileSource(source, type) };
      },
    },
    output: {
      accepts: isContent,
      reference: fileRefSchema,
      deliver: async (content, io) => {
        if (isFileRef(content)) return content;
        const declared = content instanceof PreparedContent ? content.mimeType : undefined;
        return io.write(writable(content), {
          mimeType: mimeType ?? declared ?? OCTET_STREAM,
          name: preparedName(content) ?? name,
        });
      },
    },
  });
}
