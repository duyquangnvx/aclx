import type { IncomingHttpHeaders } from "node:http";
import { unescape } from "node:querystring";

import type { Content } from "../writes/ledger.ts";
import type { Checked } from "./input.ts";
import type { Reply } from "./reply.ts";

/**
 * One request to an operation: `create` applies a creation and `change` an update or a delete, and
 * both record what was applied. A held reply waits inside them while other requests are answered, so
 * a `change` checks in `make` whatever it depends on.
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
  readonly change: <T>(id: string, content: Content, make: () => Checked<T>) => Promise<Checked<T>>;
}

export type Handler = (call: Call) => Promise<Reply> | Reply;

/** What answers a request: a handler that needs an account's token, or a reply that anyone gets. */
export type Matched =
  | { readonly access: "account"; readonly handle: Handler }
  | { readonly access: "public"; readonly answer: () => Reply };

export interface Operation {
  readonly method: string;
  readonly match: (pathname: string) => Matched | null;
}

/** An operation on a fixed path, such as `/shows`. */
export function onPath(method: string, path: string, handle: Handler): Operation {
  return {
    method,
    match: (pathname) => (pathname === path ? { access: "account", handle } : null),
  };
}

/** An operation on a fixed path that needs no token. */
export function onPublicPath(method: string, path: string, answer: () => Reply): Operation {
  return { method, match: (pathname) => (pathname === path ? { access: "public", answer } : null) };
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
      return { access: "account", handle: (call) => handle(call, unescape(segment)) };
    },
  };
}
