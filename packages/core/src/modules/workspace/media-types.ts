import { extname } from "node:path";

export const OCTET_STREAM = "application/octet-stream";

const EXTENSIONS: ReadonlyMap<string, string> = new Map([
  [OCTET_STREAM, "bin"],
  ["application/gzip", "gz"],
  ["application/json", "json"],
  ["application/pdf", "pdf"],
  ["application/x-ndjson", "jsonl"],
  ["application/xml", "xml"],
  ["application/zip", "zip"],
  ["audio/mpeg", "mp3"],
  ["image/gif", "gif"],
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/svg+xml", "svg"],
  ["image/webp", "webp"],
  ["text/csv", "csv"],
  ["text/html", "html"],
  ["text/markdown", "md"],
  ["text/plain", "txt"],
  ["text/yaml", "yaml"],
  ["video/mp4", "mp4"],
]);

const MEDIA_TYPES: ReadonlyMap<string, string> = new Map([
  ...[...EXTENSIONS].map(([mediaType, extension]) => [extension, mediaType] as const),
  ["jpeg", "image/jpeg"],
  ["htm", "text/html"],
  ["yml", "text/yaml"],
  ["ndjson", "application/x-ndjson"],
]);

/** The file extension an Artifact of this media type gets, without the dot, or `null` for a media type outside the table. */
export function extensionOf(mediaType: string): string | null {
  return EXTENSIONS.get(mediaType) ?? null;
}

/** The media type of an existing file from its extension, else `application/octet-stream`. */
export function mediaTypeOf(path: string): string {
  return MEDIA_TYPES.get(extname(path).slice(1).toLowerCase()) ?? OCTET_STREAM;
}
