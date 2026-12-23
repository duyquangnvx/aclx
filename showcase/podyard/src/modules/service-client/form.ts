import { randomUUID } from "node:crypto";

import type { RequestBody } from "./service-client.ts";

/** A `multipart/form-data` body (RFC 7578), whose Blob parts are sent as files and read only while they are sent. */
export function formBody(parts: Readonly<Record<string, string | Blob>>): RequestBody {
  const boundary = `podyard-${randomUUID()}`;
  const encoded = Object.entries(parts).flatMap(([name, part]) => {
    const disposition = `--${boundary}\r\nContent-Disposition: form-data; name="${name}"`;
    return typeof part === "string"
      ? [`${disposition}\r\n\r\n${part}\r\n`]
      : [`${disposition}; filename="${name}"\r\nContent-Type: ${part.type}\r\n\r\n`, part, "\r\n"];
  });
  return {
    type: `multipart/form-data; boundary=${boundary}`,
    content: new Blob([...encoded, `--${boundary}--\r\n`]),
  };
}
