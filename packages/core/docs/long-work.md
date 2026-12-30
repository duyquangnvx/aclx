---
title: Work that takes long
description: Return at once while a service goes on working, wait for it when the caller asks, and know what --timeout, Ctrl+C and SIGTERM do to a command.
---

# Work that takes long

Some commands only start the work: a service accepts a job and finishes it later. Return at once with the ID and the state, wrapped in `pending(data, next(path, input))`, where `next` names the command that reports the state later.

```ts
// src/commands/order/export.ts
import { defineCommand, next, pending } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";

import { exportSchema } from "../../export.js";

export const input = {};

export default defineCommand({
  description: "Export every order to a file in the shop",
  input,
  output: exportSchema,
  execution: { effect: "write", idempotency: "none" },
  errors: HTTP_ERRORS,
  run: async ({ deps: { service } }) => {
    const started = await service.write({
      method: "POST",
      path: ["exports"],
      reply: exportSchema,
    });
    if (!started.ok) return httpFail(started);
    if (started.value.state === "ready") return started.value;
    return pending(started.value, next("order export-status", { id: started.value.id }));
  },
});
```

```ts
// src/export.ts
import { z } from "zod";

export const exportSchema = z.object({ id: z.string(), state: z.enum(["running", "ready"]) });
```

```text
$ shop order export
{"ok":true,"data":{"id":"export_3","state":"running"},"next":{"command":"shop order export-status export_3","argv":["shop","order","export-status","export_3"]},"meta":{...}}
```

Use `pending` only while the work is not finished, because the caller takes a result without `next` as finished. A command with a `plan` can use it too, but `plan` itself never returns it. The result cannot be [a Collection](collections.md).

## Wait when the caller asks

Wait in a command only when the caller asks for it, as with `--wait` here, since what runs the CLI may stop a command that takes long.

```ts
// src/commands/order/export-status.ts
import { setTimeout as sleep } from "node:timers/promises";

import { defineCommand, fail } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { exportSchema } from "../../export.js";

const ASK_AGAIN_MS = 2000;

export const input = {
  id: z.string().min(1).describe("The export's ID"),
  wait: z.boolean().default(false).describe("Answer only when the export is ready"),
};

export default defineCommand({
  description: "Say whether an export is ready",
  input,
  output: exportSchema,
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  errors: [...HTTP_ERRORS, "NOT_FOUND"],
  run: async ({ input: { id, wait }, deps: { service }, signal }) => {
    for (;;) {
      const found = await service.read({
        path: ["exports", id],
        reply: exportSchema,
        refusals: [404],
      });
      if (!found.ok) {
        if (found.reason !== "refused") return httpFail(found);
        return fail("NOT_FOUND", { message: `No export has the ID ${id}` });
      }
      if (!wait || found.value.state === "ready") return found.value;
      await sleep(ASK_AGAIN_MS, undefined, { signal });
    }
  },
});
```

```text
$ shop order export-status export_3 --wait --timeout 30s
{"ok":false,"error":{"code":"DEADLINE_EXCEEDED","message":"The limit of --timeout 30s ran out","outcome":"not_applied","recovery":{"strategy":"retry"},"details":{"timeoutMs":30000}},"meta":{...}}
```

`sleep` throws once `signal` is aborted, and the framework makes `DEADLINE_EXCEEDED` of it.

## When the Run is stopped

Every command accepts `--timeout` with a unit, such as `500ms`, `30s`, `2m` or `1h`, and can be stopped by Ctrl+C or SIGTERM. You declare nothing for it. The framework then aborts `signal`, an [`AbortSignal`](https://nodejs.org/api/globals.html#class-abortsignal) that `plan`, `run` and [the factory](connect.md#the-factory) receive. The HTTP client follows it already. Pass it to whatever else you wait for: `fetch`, a timer, or [a client of your own](own-client.md#stop-with-signal).

- **Your code has 500 ms to finish**, the disposal of the Dependencies included. When it fails in that time, the framework puts its own code in place of yours: `DEADLINE_EXCEEDED`, or `CANCELLED` with exit code 130 after Ctrl+C and 143 after SIGTERM. When it succeeds, the caller gets the result.
- **What your handler returns about the change is kept.** Report a request that was cut off as you report any lost reply. The framework keeps the `outcome`, the `command` and the `message` of the `fail()` or `httpFail()`, after its own sentence:

```text
$ shop order refund order_7 --amount 20 --yes --timeout 5s
{"ok":false,"error":{"code":"DEADLINE_EXCEEDED","message":"The limit of --timeout 5s ran out. The request to the shop was stopped before its reply arrived, so the request may or may not have been carried out","outcome":"unknown","recovery":{"strategy":"reconcile","command":"shop order get order_7","argv":["shop","order","get","order_7"]},"details":{"timeoutMs":5000}},"meta":{...}}
```

- **When your code throws or does not finish in time**, the framework answers without it. The `outcome` is `not_applied` on a `read` command and `unknown` on any other, and no command is suggested. When only the disposal takes too long or throws, the result stands and gets a warning.
- **Between `plan` and `run`**, or between two pages of `--all`, nothing further is called.
- **Leave the signals to the framework.** A listener of your own that calls `process.exit` costs the caller the Envelope.
- **Code that blocks the event loop**, such as `execFileSync` or a long computation, delays all of this. Move it to a child process or a worker.
- **On Windows only Ctrl+C reaches a program.** `kill()` and `taskkill /F` end it without an Envelope, so a caller that needs an answer passes `--timeout`.
