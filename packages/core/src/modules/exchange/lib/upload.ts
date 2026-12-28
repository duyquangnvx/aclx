import { once } from "node:events";
import type { ClientRequest } from "node:http";

import type { Content } from "../content.ts";
import { readPastFailedWrites } from "./failed-writes.ts";

/** The sending of a body. `over` settles when all of it is handed over or no more is sent, and `throwIfUnreadable` then throws what made the body unreadable. */
export type Upload = {
  readonly over: Promise<void>;
  readonly stop: () => void;
  readonly throwIfUnreadable: () => void;
};

/** Sends the body of a request, no faster than the service takes it, and ends the request. When the body cannot be read it destroys the request, whose end the service never gets. */
export function startUpload(request: ClientRequest, content: Content | undefined): Upload {
  const stopped = Promise.withResolvers<void>();
  let isStopped = false;
  const stop = (): void => {
    isStopped = true;
    stopped.resolve();
  };
  request.once("error", stop).once("close", stop);
  if (content !== undefined) {
    request.once("socket", (socket) => {
      request.once("finish", readPastFailedWrites(socket, stop));
    });
  }

  const sendPart = async (chunk: Uint8Array): Promise<void> => {
    const taken = Promise.withResolvers<void>();
    request.write(chunk, () => {
      taken.resolve();
    });
    return Promise.race([taken.promise, stopped.promise]);
  };
  const send = async (): Promise<void> => {
    for await (const chunk of content?.read() ?? []) {
      if (isStopped) return;
      await sendPart(chunk);
    }
    if (isStopped) return;
    const finished = once(request, "finish");
    request.end();
    await finished;
  };

  let unreadable: { readonly error: unknown } | undefined;
  const sent = send().catch((error: unknown) => {
    if (isStopped) return;
    unreadable = { error };
    request.destroy();
  });
  return {
    over: Promise.race([sent, stopped.promise]),
    stop,
    throwIfUnreadable: () => {
      if (unreadable !== undefined) throw unreadable.error;
    },
  };
}
