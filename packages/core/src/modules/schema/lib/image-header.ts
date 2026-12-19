export const IMAGE_FORMATS = {
  png: { mediaType: "image/png", label: "PNG" },
  jpeg: { mediaType: "image/jpeg", label: "JPEG" },
  gif: { mediaType: "image/gif", label: "GIF" },
  webp: { mediaType: "image/webp", label: "WebP" },
} as const;

export type ImageFormat = keyof typeof IMAGE_FORMATS;

export const IMAGE_MEDIA_TYPES: readonly MediaTypeOf<ImageFormat>[] = Object.values(
  IMAGE_FORMATS,
).map((format) => format.mediaType);

export type MediaTypeOf<F extends ImageFormat> = (typeof IMAGE_FORMATS)[F]["mediaType"];

export type ImageHeader = {
  readonly format: ImageFormat;
  readonly width: number;
  readonly height: number;
};

export type HeaderSource = { read(position: number, length: number): Promise<Uint8Array> };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_HEADER_LENGTH = 24;
const GIF_HEADER_LENGTH = 10;
const WEBP_HEADER_LENGTH = 30;
const VP8L_HEADER_LENGTH = 25;
const JPEG_MARKER = 0xff;
const JPEG_START_OF_SCAN = 0xda;
const JPEG_END_OF_IMAGE = 0xd9;
const JPEG_STANDALONE = new Set([0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7]);
const JPEG_NOT_FRAMES = new Set([0xc4, 0xc8, 0xcc]);
const JPEG_FIRST_FRAME = 0xc0;
const JPEG_LAST_FRAME = 0xcf;
const VP8_START_CODE = [0x9d, 0x01, 0x2a];
const VP8L_SIGNATURE = 0x2f;
const FOURTEEN_BITS = 0x3fff;

const ascii = (bytes: Uint8Array, start: number, length: number): string =>
  String.fromCharCode(...bytes.subarray(start, start + length));

const startsWith = (bytes: Uint8Array, at: number, expected: readonly number[]): boolean =>
  expected.every((byte, index) => bytes[at + index] === byte);

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function pngHeader(bytes: Uint8Array): ImageHeader | null {
  if (bytes.length < PNG_HEADER_LENGTH || ascii(bytes, 12, 4) !== "IHDR") return null;
  const data = view(bytes);
  return { format: "png", width: data.getUint32(16), height: data.getUint32(20) };
}

function gifHeader(bytes: Uint8Array): ImageHeader | null {
  if (bytes.length < GIF_HEADER_LENGTH) return null;
  const data = view(bytes);
  return { format: "gif", width: data.getUint16(6, true), height: data.getUint16(8, true) };
}

function webpHeader(bytes: Uint8Array): ImageHeader | null {
  const chunk = ascii(bytes, 12, 4);
  if (bytes.length < (chunk === "VP8L" ? VP8L_HEADER_LENGTH : WEBP_HEADER_LENGTH)) return null;
  const data = view(bytes);
  const uint24 = (at: number): number => data.getUint16(at, true) + ((bytes[at + 2] ?? 0) << 16);
  switch (chunk) {
    case "VP8 ":
      if (!startsWith(bytes, 23, VP8_START_CODE)) return null;
      return {
        format: "webp",
        width: data.getUint16(26, true) & FOURTEEN_BITS,
        height: data.getUint16(28, true) & FOURTEEN_BITS,
      };
    case "VP8L": {
      if (bytes[20] !== VP8L_SIGNATURE) return null;
      const bits = data.getUint32(21, true);
      return {
        format: "webp",
        width: (bits & FOURTEEN_BITS) + 1,
        height: ((bits >>> 14) & FOURTEEN_BITS) + 1,
      };
    }
    case "VP8X":
      return { format: "webp", width: uint24(24) + 1, height: uint24(27) + 1 };
    default:
      return null;
  }
}

function isFrame(marker: number): boolean {
  return marker >= JPEG_FIRST_FRAME && marker <= JPEG_LAST_FRAME && !JPEG_NOT_FRAMES.has(marker);
}

async function jpegHeader(file: HeaderSource): Promise<ImageHeader | null> {
  let offset = 2;
  for (;;) {
    const segment = await file.read(offset, 9);
    if (segment.length < 2 || segment[0] !== JPEG_MARKER) return null;
    const marker = segment[1] ?? 0;
    if (marker === JPEG_MARKER) {
      offset += 1;
    } else if (JPEG_STANDALONE.has(marker)) {
      offset += 2;
    } else if (marker === JPEG_START_OF_SCAN || marker === JPEG_END_OF_IMAGE) {
      return null;
    } else {
      if (segment.length < 4) return null;
      const data = view(segment);
      if (isFrame(marker)) {
        if (segment.length < 9) return null;
        return { format: "jpeg", width: data.getUint16(7), height: data.getUint16(5) };
      }
      offset += 2 + data.getUint16(2);
    }
  }
}

/** Reads the format, width and height of a PNG, JPEG, GIF or WebP image from its leading bytes, or `null` for anything else. */
export async function readImageHeader(file: HeaderSource): Promise<ImageHeader | null> {
  const head = await file.read(0, WEBP_HEADER_LENGTH);
  if (startsWith(head, 0, PNG_SIGNATURE)) return pngHeader(head);
  if (ascii(head, 0, 6) === "GIF87a" || ascii(head, 0, 6) === "GIF89a") return gifHeader(head);
  if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 4) === "WEBP") return webpHeader(head);
  if (startsWith(head, 0, [JPEG_MARKER, 0xd8, JPEG_MARKER])) return jpegHeader(file);
  return null;
}
