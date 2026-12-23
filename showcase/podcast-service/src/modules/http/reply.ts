import { STATUS_CODES } from "node:http";

export interface Reply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | Uint8Array;
}

export function json(status: number, value: unknown): Reply {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value),
  };
}

export function ok(mediaType: string, body: string | Uint8Array): Reply {
  return { status: 200, headers: { "content-type": mediaType }, body };
}

const TYPE_PREFIX = "tag:podcast-service.example,2026:";

interface ProblemKind {
  readonly name: string;
  readonly title: string;
}

/** An RFC 9457 problem document. Without a `kind` its meaning is that of its status code. */
export function problem(
  status: number,
  detail: string,
  headers: Readonly<Record<string, string>> = {},
  kind?: ProblemKind,
): Reply {
  const { type, title } =
    kind === undefined
      ? { type: "about:blank", title: STATUS_CODES[status] ?? "Unknown Error" }
      : { type: `${TYPE_PREFIX}${kind.name}`, title: kind.title };
  return {
    status,
    headers: { ...headers, "content-type": "application/problem+json" },
    body: JSON.stringify({ type, title, status, detail }),
  };
}
