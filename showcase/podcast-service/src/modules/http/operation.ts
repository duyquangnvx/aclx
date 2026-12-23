import type { IncomingHttpHeaders } from "node:http";
import { unescape } from "node:querystring";

import type { Content } from "../writes/ledger.ts";
import type { Reply } from "./reply.ts";

/**
 * One request to an operation. `token` identifies the account. `create` applies a creation and records
 * it; a held reply waits inside it, so a handler is still processing the request until it returns.
 */
export interface Call {
  readonly token: string;
  readonly headers: IncomingHttpHeaders;
  readonly query: URLSearchParams;
  readonly body: Uint8Array;
  readonly create: <T extends { readonly id: string }>(
    content: Content,
    make: () => T,
  ) => Promise<T>;
}

export type Handler = (call: Call) => Promise<Reply> | Reply;

export interface Operation {
  readonly method: string;
  readonly match: (pathname: string) => Handler | null;
}

/** An operation on a fixed path, such as `/shows`. */
export function onPath(method: string, path: string, handle: Handler): Operation {
  return { method, match: (pathname) => (pathname === path ? handle : null) };
}

/** An operation on `<collection>/<id><rest>`, such as `/shows/{id}`, whose handler also gets the decoded ID. */
export function onItem(
  method: string,
  collection: string,
  rest: string,
  handle: (call: Call, id: string) => Promise<Reply> | Reply,
): Operation {
  const prefix = `${collection}/`;
  return {
    method,
    match: (pathname) => {
      if (!pathname.startsWith(prefix) || !pathname.endsWith(rest)) return null;
      const segment = pathname.slice(prefix.length, pathname.length - rest.length);
      if (segment === "" || segment.includes("/")) return null;
      return (call) => handle(call, unescape(segment));
    },
  };
}
