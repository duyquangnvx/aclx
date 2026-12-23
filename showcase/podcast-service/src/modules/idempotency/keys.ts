import type { IncomingHttpHeaders } from "node:http";
import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import { problem, type Reply } from "../http/reply.ts";
import type { Content } from "../writes/ledger.ts";

const nonEmptyStructuredFieldString = z.string().regex(/^"(?:[ !#-[\]-~]|\\["\\])+"$/u);

const NOT_A_KEY = problem(
  400,
  "Idempotency-Key must be one string of printable ASCII characters in double quotes, and not empty.",
);

const IN_PROGRESS = problem(
  409,
  "The first request with this key is still being processed. Repeat this one, unchanged, to get its result.",
  {},
  {
    type: "tag:podcast-service.example,2026:idempotency-key-in-progress",
    title: "A request is outstanding for this Idempotency-Key",
  },
);

const REUSED = problem(
  422,
  "This key was sent with other content. Nothing was applied. Send new content with a new key.",
  {},
  {
    type: "tag:podcast-service.example,2026:idempotency-key-reused",
    title: "Idempotency-Key is already used",
  },
);

interface KeyableRequest {
  readonly token: string;
  readonly headers: IncomingHttpHeaders;
  readonly content: Content;
}

/**
 * `once` carries a request out once per account and key, and every time when it has no key. A key is
 * taken before `carryOut` runs, so refuse a request before calling it.
 */
export interface IdempotencyKeys {
  readonly once: (request: KeyableRequest, carryOut: () => Promise<Reply>) => Promise<Reply>;
}

type KeyUse = { readonly content: Content } & (
  | { readonly state: "in-progress" }
  | { readonly state: "completed"; readonly reply: Reply }
);

export function createIdempotencyKeys(): IdempotencyKeys {
  const uses = new Map<string, KeyUse>();

  return {
    once: async ({ token, headers, content }, carryOut) => {
      const header = headers["idempotency-key"];
      if (header === undefined) return carryOut();
      const key = nonEmptyStructuredFieldString.safeParse(header);
      if (!key.success) return NOT_A_KEY;

      const ownKey = JSON.stringify([token, key.data]);
      const use = uses.get(ownKey);
      if (use !== undefined) {
        if (!isDeepStrictEqual(use.content, content)) return REUSED;
        return use.state === "completed" ? use.reply : IN_PROGRESS;
      }
      uses.set(ownKey, { content, state: "in-progress" });
      const reply = await carryOut();
      uses.set(ownKey, { content, state: "completed", reply });
      return reply;
    },
  };
}
