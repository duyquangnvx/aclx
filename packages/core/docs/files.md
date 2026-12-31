---
title: Take, return and upload files
description: Take a file or an image as input, return one that the framework writes to disk for the caller, and send one to an HTTP service.
---

# Take, return and upload files

Bytes never travel in the Envelope. An input field declared `t.file()` or `t.image()` takes a path, and an output field declared so becomes a file with its path in `data`.

## Return a file

```ts
// src/commands/order/invoice.ts
import { defineCommand, fail, t } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { orderIdSchema } from "../../order.js";

export const input = {
  id: orderIdSchema.describe("The order's ID"),
};

export default defineCommand({
  description: "Download the invoice of an order as a PDF file",
  input,
  output: z.object({ invoice: t.file({ mimeType: "application/pdf" }) }),
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  errors: [...HTTP_ERRORS, "NOT_FOUND"],
  run: async ({ input: { id }, deps: { service } }) => {
    const invoice = await service.read({
      path: ["orders", id, "invoice"],
      reply: (bytes) => bytes,
      refusals: [404],
    });
    if (invoice.ok) return { invoice: invoice.value };
    if (invoice.reason !== "refused") return httpFail(invoice);
    return fail("NOT_FOUND", { message: `No order has the ID ${id}` });
  },
});
```

```text
$ shop order invoice order_7
{"ok":true,"data":{"invoice":{"path":"/home/ana/work/.shop/artifacts/019b.../invoice.pdf","mimeType":"application/pdf","size":18211}},"meta":{...}}
```

**Download with the HTTP client, as here**, and leave room in [`timeoutMs`](connect.md#the-client) for the largest file. It holds the whole reply in memory. Only for a file that does not fit there, send the request with `fetch` yourself and return the stream.

For a `t.file()` field, return one of:

- a `Uint8Array`, a Node stream or a web stream;
- `content.bytes(bytes, { name })` or `content.base64(text, { mimeType, name })`, to choose the name in the handler, and the media type when the field has none;
- `await artifacts.ref(path)` for a file that is on disk already; `artifacts` is an argument of `run`.

`t.image()` as an output also checks that the bytes are an image, and adds `width` and `height`.

**Where it goes:** the file is an **Artifact** in the CLI's **Workspace**, at `.shop/artifacts/<runId>/`. The Workspace is the folder `.shop`, named after the CLI, at the root of the git repository or else in the working directory. `SHOP_WORKSPACE` names another folder to put `.shop` in. The Workspace has its own `.gitignore`, and the framework does not delete old files. An Artifact is named after its field unless you give a `name`, and two of one Run need different names.

**When the file is the whole output**, as in `output: t.file({ mimeType: "application/pdf" })`, the caller also gets `--output <path>` to choose where it goes, and `--output -` for the bytes on stdout, where only the exit code says whether they are complete.

**Let a stream follow `signal`, and fail when it is aborted.** A stream that just ends looks complete, and the caller gets a cut-off file as a success. The body of a `fetch` that was given `signal` does this by itself, and Node's [`addAbortSignal(signal, stream)`](https://nodejs.org/api/stream.html#streamaddabortsignalsignal-stream) does it for any other. A file that was not finished never appears under its own name.

## Take a file

`t.file()` and `t.image()` in the input take a path, or `-` for stdin. Before the Dependencies are built, the framework checks that the file can be read, and that an image is PNG, JPEG, GIF or WebP, or what `t.image({ format: ["png", "jpeg"] })` allows. A file that fails this is `INVALID_INPUT`.

`run` gets an object with `path`, `mimeType`, `bytes()` and `text()`, and an image has `width` and `height` too. `path` is `null` for stdin. `mimeType` is only a guess from the extension of the path, and `application/octet-stream` for stdin: `t.file()` does not look at the contents, and its `mimeType` option is for an output. The contents are read when you ask for them, so in a command that makes several changes, read them before the first one.

To read a long text into a string field, use [`cli.file`](commands.md#input) instead. For a format of your own, see `t.defineType` in [define-type.d.ts](../dist/modules/schema/lib/define-type.d.ts).

A file type may sit in `z.object`, `z.array` and `z.union`, and take `.optional()`, `.nullable()`, `.describe()` and `.meta()`. Any other wrapper is an error, and so is a `.refine()` on a file or on what holds one: put the check on a part without the file, or [in the handler](failures.md#wrong-input). A list of files may have `.min()` and `.max()`. [The items of a list](collections.md) and a `planOutput` cannot hold a file.

## Upload a file

The `body` of [a `write`](http.md#a-request) may be a `Blob`, sent with its `type`, a `FormData`, sent as `multipart/form-data`, or a `Uint8Array`. [`openAsBlob`](https://nodejs.org/api/fs.html#fsopenasblobpath-options) makes a Blob that is read while it is sent, so the size of the file does not matter:

```ts
// src/commands/product/manual.ts
import { openAsBlob } from "node:fs";

import { defineCommand, fail, t } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

export const input = {
  id: z.string().min(1).describe("The product's ID"),
  manual: t.file().describe("The manual, a PDF file"),
};

export default defineCommand({
  description: "Replace the manual of a product",
  input,
  output: z.object({ pages: z.int() }),
  execution: { effect: "destructive", idempotency: "natural" },
  errors: [...HTTP_ERRORS, "NOT_FOUND"],
  run: async ({ input: { id, manual }, deps: { service } }) => {
    const type = "application/pdf";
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

It is `destructive` because [nobody can read the earlier manual](commands.md#execution) from the shop. A file that changes while it is sent ends the Run in `INTERNAL`. A stream is a type error, since its length is not known. Leave room in [`timeoutMs`](connect.md#the-client) for the largest file.
