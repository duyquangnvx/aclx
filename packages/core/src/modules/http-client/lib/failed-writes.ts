import type { Socket } from "node:net";

import { z } from "zod";

type Written = Parameters<Socket["_write"]>[2];

const closedSchema = z.object({ code: z.enum(["EPIPE", "ECONNRESET", "ECONNABORTED"]) });

/** Keeps a socket open whose write failed because the other side has closed it, and calls `onFailure`, so that a reply that came before is still read: Node destroys the socket otherwise, with that reply in it. The reading then ends with the reply or with an error of its own. It returns the function that gives the socket back as it was. */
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
  const own: Pick<Socket, "_write" | "_writev"> = {
    _write: (chunk, encoding, written) => {
      write(chunk, encoding, unlessFailed(written));
    },
    _writev: (chunks, written) => writeMany?.(chunks, unlessFailed(written)),
  };
  Object.assign(socket, own);
  return () => {
    for (const name of Object.keys(own)) Reflect.deleteProperty(socket, name);
  };
}
