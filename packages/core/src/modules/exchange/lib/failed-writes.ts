import type { Socket } from "node:net";

import { z } from "zod";

type Written = Parameters<Socket["_write"]>[2];

const closedSchema = z.object({ code: z.enum(["EPIPE", "ECONNRESET", "ECONNABORTED"]) });

/** Keeps a socket open after a write that failed because the other side has closed it, so that a reply that came before is still read (`docs/adr/0023`). It calls `onFailure` then, and returns the function that gives the socket back as it was. */
export function readPastFailedWrites(socket: Socket, onFailure: () => void): () => void {
  // oxlint-disable-next-line eslint/no-underscore-dangle -- Node names the method so that a stream writes with.
  const write = socket._write.bind(socket);
  // oxlint-disable-next-line eslint/no-underscore-dangle -- As above.
  const writeMany = socket._writev?.bind(socket);
  const unlessFailed =
    (written: Written): Written =>
    (error) => {
      if (closedSchema.safeParse(error).success) onFailure();
      else written(error);
    };
  const wrapped: Pick<Socket, "_write" | "_writev"> = {
    _write: (chunk, encoding, written) => {
      write(chunk, encoding, unlessFailed(written));
    },
    ...(writeMany === undefined
      ? {}
      : {
          _writev: (chunks, written) => {
            writeMany(chunks, unlessFailed(written));
          },
        }),
  };
  const before = Object.keys(wrapped).map(
    (name) => [name, Object.getOwnPropertyDescriptor(socket, name)] as const,
  );
  Object.assign(socket, wrapped);
  return () => {
    for (const [name, own] of before) {
      Reflect.deleteProperty(socket, name);
      if (own !== undefined) Object.defineProperty(socket, name, own);
    }
  };
}
