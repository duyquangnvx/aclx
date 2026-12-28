/** The bytes of a body. `read` starts at the first one each time, and rejects when it cannot give all of `size`. */
export type Content = {
  readonly size: number;
  readonly read: () => AsyncIterable<Uint8Array>;
};

class UnreadableBody extends Error {
  constructor(cause: unknown) {
    super("Cannot read a part of the request while sending it", { cause });
  }
}

async function* bytesOf(blob: Blob): AsyncGenerator<Uint8Array> {
  let left = blob.size;
  try {
    for await (const chunk of blob.stream()) {
      left -= chunk.byteLength;
      if (left < 0) break;
      yield chunk;
    }
  } catch (cause) {
    throw new UnreadableBody(cause);
  }
  if (left !== 0) {
    throw new UnreadableBody(
      new Error(`Expected a Blob to give its ${String(blob.size)} bytes, and it gave others`),
    );
  }
}

/** A piece of a body: bytes, or a Blob that is read while it is sent. */
export type Part = Uint8Array | Blob;

export function contentOf(parts: readonly Part[]): Content {
  return {
    size: parts.reduce(
      (size, part) => size + (part instanceof Blob ? part.size : part.byteLength),
      0,
    ),
    read: async function* read() {
      for (const part of parts) {
        if (part instanceof Blob) yield* bytesOf(part);
        else yield part;
      }
    },
  };
}
