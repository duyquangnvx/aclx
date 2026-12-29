---
title: Take and return files
description: Take a file or an image as input, and return one that the framework writes to disk for the caller.
---

# Take and return files

Bytes never travel in the Envelope. An input field declared `t.file()` or `t.image()` takes a path, and an output field declared so becomes a file with its path in `data`.

## Return a file

```ts
// src/commands/order/invoice.ts
import { defineCommand, fail, t } from "@aclx/core";
import { z } from "zod";

import { orderIdSchema } from "../../shop.js";

export const input = {
  id: orderIdSchema.describe("The order's ID"),
};

export default defineCommand({
  description: "Download the invoice of an order as a PDF file",
  input,
  output: z.object({ invoice: t.file({ mimeType: "application/pdf" }) }),
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  errors: ["NOT_FOUND"],
  run: async ({ input: { id }, deps: { shop } }) => {
    const invoice = await shop.invoice(id);
    if (invoice === null) return fail("NOT_FOUND", { message: `No order has the ID ${id}` });
    return { invoice };
  },
});
```

```text
$ shop order invoice order_7
{"ok":true,"data":{"invoice":{"path":"/home/ana/work/.shop/artifacts/019b.../invoice.pdf","mimeType":"application/pdf","size":18211}},"meta":{...}}
```

For a `t.file()` field, return one of:

- a `Uint8Array`, a Node stream or a web stream;
- `content.bytes(bytes, { name })` or `content.base64(text, { mimeType, name })`, to choose the name or the media type in the handler;
- `await artifacts.ref(path)` for a file that is on disk already; `artifacts` is an argument of `run`.

The framework writes the file and gives `{ path, mimeType, size }` with an absolute path. The folder is `.<name of the CLI>/artifacts/<runId>/`, at the root of the git repository or else in the working directory. `SHOP_WORKSPACE` in the environment moves it, with the name of the CLI for `SHOP`. The folder has its own `.gitignore`, and the framework does not delete old files.

The file is named after its field, or after the command when the file is the whole output, with an extension for its media type. A `name` in `t.file({ name })` or in `content.bytes()` replaces that. Two files of one Run need different names.

When the file is the whole output, as in `output: t.file({ mimeType: "application/pdf" })`, the caller also gets `--output <path>` to choose where it goes, and `--output -` to get the bytes on stdout.

`t.image()` as an output checks that the bytes are an image and adds `width` and `height`.

### When a Run is stopped

A file can still be on its way when [`--timeout`](runs.md#limit-a-run-with---timeout) runs out or [Ctrl+C](runs.md#ctrlc-and-sigterm) stops the Run. It is written under a temporary name first and gets its own name when it is complete, so the caller never finds half a file:

| The caller gave   | What a stopped Run leaves                                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--output <path>` | The whole new file, or what was there before: nothing, or the older file. A temporary file `.<name>.<runId>.tmp` may stay beside it                                                      |
| Neither           | Of several files, those that were complete, in the folder of the Run. The failure does not name them. Temporary files may stay in `.<name of the CLI>/tmp/<runId>/`                      |
| `--output -`      | On stdout, the part sent before the Run was stopped; bytes and files on disk are sent for 500 ms more. The failure is on stderr, so check the exit code before you use what stdout holds |

A file that is complete within 500 ms after that makes the Run a success. On a `write` or `destructive` command the failure has `outcome: "applied"`, because `run` had already returned. A `CLEANUP_FAILED` warning says that temporary files may be left.

When the reader of `--output -` leaves before the end, as in `... --output - | head`, the stream is stopped too, [with exit code 141](runs.md#when-stdout-cannot-be-written).

Make a stream you return follow `signal`, and make it **fail** when `signal` is aborted. A stream that just ends looks complete, and the caller gets a cut-off file as a success. The body of a `fetch` that was given `signal` fails by itself, and Node's [`addAbortSignal(signal, stream)`](https://nodejs.org/api/stream.html#streamaddabortsignalsignal-stream) does it for any other stream.

## Take a file

```ts
// src/commands/product/photo.ts
import { defineCommand, fail, t } from "@aclx/core";
import { z } from "zod";

export const input = {
  product: z.string().min(1).describe("The product's ID"),
  photo: t.image({ format: ["png", "jpeg"] }).describe("The new photo, a PNG or JPEG file"),
};

export default defineCommand({
  description: "Replace the photo of a product",
  input,
  output: z.object({ width: z.number(), height: z.number() }),
  execution: { effect: "destructive", idempotency: "natural" },
  cli: { positional: ["product", "photo"] },
  errors: ["NOT_FOUND"],
  run: async ({ input: { product, photo }, deps: { shop } }) => {
    const found = await shop.setPhoto(product, await photo.bytes(), photo.mimeType);
    if (!found) return fail("NOT_FOUND", { message: `No product has the ID ${product}` });
    return { width: photo.width, height: photo.height };
  },
});
```

It is `destructive` because [nobody can read the earlier photo](runs.md#execution) from the shop.

The caller passes a path, or `-` for stdin. Before the Dependencies are built, the framework checks that the file can be read, and that an image is one of the formats. A file that fails this is `INVALID_INPUT`. `run` gets an object with `path`, `mimeType`, `bytes()` and `text()`, and an image has `width` and `height` too. The contents are read when you ask for them. In a command that makes several changes, read them before the first one: when the file is gone by then, `bytes()` throws, and the caller learns nothing of the changes already made.

`t.image()` accepts PNG, JPEG, GIF and WebP. `format` narrows it to one format or to a list.

To read a long text into a string field, use [`cli.file`](commands.md#input) instead.

## A file type of your own

`t.defineType` makes a type for another format. Its `resolve` checks the file and returns what the handler gets, or a message for the caller. Its `deliver` does the reverse for an output. See `TypeDefinition` in [define-type.d.ts](../dist/modules/schema/lib/define-type.d.ts).

A file type may sit in `z.object`, `z.array` and `z.union`, and take `.optional()`, `.nullable()`, `.describe()` and `.meta()`. Any other wrapper or a `.refine()` is an error.
