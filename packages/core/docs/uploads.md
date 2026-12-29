---
title: Upload a file
description: Send a file, a form or bytes with the HTTP client of @aclx/core/http, and know what happens when the file changes or the service answers early.
---

# Upload a file

The `body` of [a request that changes something](http.md#a-request-that-changes-something) can hold more than JSON:

| `body`         | Sent as                                                                    |
| -------------- | -------------------------------------------------------------------------- |
| A `Uint8Array` | Its bytes, with the `content-type` of the client's `headers`, or with none |
| A `Blob`       | Its bytes, with its `type` as the media type                               |
| A `FormData`   | `multipart/form-data`, with the files that it holds                        |

A Blob of a file is read while it is sent, so its size does not matter to the memory. Node makes one with [`openAsBlob`](https://nodejs.org/api/fs.html#fsopenasblobpath-options) from the `path` of a [`t.file()`](files.md#take-a-file) input:

```ts
// src/commands/product/manual.ts
import { openAsBlob } from "node:fs";

import { defineCommand, fail, t } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

export const input = {
  id: z
    .string()
    .regex(/^product_\d+$/u, "Expected an ID such as product_1")
    .describe("The product's ID"),
  manual: t.file({ mimeType: "application/pdf" }).describe("The manual, a PDF file"),
};

export default defineCommand({
  description: "Replace the manual of a product",
  input,
  output: z.object({ pages: z.int() }),
  execution: { effect: "destructive", idempotency: "natural" },
  errors: [...HTTP_ERRORS, "NOT_FOUND"],
  run: async ({ input: { id, manual }, deps: { service } }) => {
    const type = manual.mimeType;
    const file =
      manual.path === null
        ? new Blob([await manual.bytes()], { type })
        : await openAsBlob(manual.path, { type });
    const form = new FormData();
    form.set("language", "en");
    form.set("manual", file, "manual.pdf");
    const replaced = await service.write({
      method: "PUT",
      path: ["products", id, "manual"],
      body: form,
      reply: z.object({ pages: z.int() }),
      refusals: [404, 413],
    });
    if (replaced.ok) return replaced.value;
    if (replaced.reason !== "refused") return httpFail(replaced);
    const { refusal, message } = replaced;
    return refusal === 404
      ? fail("NOT_FOUND", { message })
      : fail("INVALID_INPUT", { issues: [{ path: ["manual"], message }] });
  },
});
```

`path` is `null` for stdin, whose bytes are in memory anyway. A text in another format, such as `application/x-www-form-urlencoded`, goes as a Blob too: `new Blob([text], { type })`. A stream is a type error, since its length is not known.

- **A form is written as a browser writes it.** A line break in a text field becomes CRLF, so put a text that must stay as it is in a Blob.
- **A file that changes, or that cannot be read to its end, ends the Run in `INTERNAL`.** The service never gets the end of that request.
- **A service may answer before it has the whole body**, as with a 413 for a file that is too large. The client then sends no more, and the answer counts [like any other](http.md#failures). After a success it sends the rest, and when that is cut off by the time limit, the write is `unknown`.
