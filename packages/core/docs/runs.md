---
title: What happens in a Run
description: The order in which the framework calls your code, where the output goes, what a thrown error becomes, how to report work that goes on, how --timeout and Ctrl+C stop a Run, and which proxy its requests use.
---

# What happens in a Run

A **Run** is one invocation of a command. The framework goes through these steps and stops at the first failure:

1. Load the module of the command.
2. Check the input and the flags. `INVALID_INPUT` names every problem found.
3. Choose the [Profile](settings.md#choose-the-profile), when the CLI has Settings.
4. Ask for `--yes` with `CONFIRMATION_REQUIRED`, when the command needs it. `--dry-run` skips this.
5. Check the [Settings](settings.md), then [the sign-in](signing-in.md).
6. Build the [Dependencies](dependencies.md).
7. Call `plan`, when the command has one.
8. Call `run`. `--dry-run` skips this.
9. Check the result against `output`, and write the [files](files.md) it holds.
10. Dispose the Dependencies and write the Envelope.

A failure up to step 6 has the `outcome` `not_started`, and one in `plan` has `not_applied`. One of `run` has the `outcome` that you return. A failure after `run`, such as a result that does not match `output`, is `applied`, or `not_applied` on a `read` command.

`--help`, `--schema`, `--context` and `--version` are answered before step 1, without a handler or the Dependencies. `--help` and `--schema` do load the command modules, so do no work at the top level of one.

## Where the output goes

- **Success:** one JSON line on stdout, exit code 0, nothing on stderr. The result is under `data`, or under `plan` with `--dry-run`.
- **Failure:** one JSON line on stderr, a [non-zero exit code](failures.md#error-codes), nothing on stdout.
- **`--value <path>` and `--output -`:** the bare value or the file on stdout, with no Envelope. A stream that fails can leave a part of the file there, so the exit code decides.
- **Nobody reads stdout any more**, as after `| head -5`: exit code 141. A command that may have changed something also writes the failure `STDOUT_CLOSED` to stderr, with `outcome: "applied"`.

Your code writes to neither stream. To tell the caller something beside the result, call `warn(message)`, an argument of `plan`, `run` and the Dependencies factory. It adds to `meta.warnings`.

## When your code throws

Return a failure you expect with [`fail()`](failures.md), and throw for the rest. The framework reports whatever `plan`, `run` or the factory throws as `INTERNAL` with exit code 5. The Envelope says only `Unexpected error in <command>`, and `--debug` prints the error and its stack on stderr.

After a throw from `run`, the `outcome` is `not_applied` on a `read` command and `unknown` on any other. So a throw is right when a write was sent and its reply makes no sense. When you know that nothing changed, or that only a part did, return `fail()` with that `outcome`.

**Await everything you start, and requests that run at the same time together, with `Promise.all`.** With `await stock; await price`, `price` can fail while only `stock` is awaited. Such an **Uncaught error** is `INTERNAL`, even when your handler then returns a success.

## When the work goes on after the Run

Some commands only start the work: a service accepts a job and finishes it later. Return at once with the ID and the state, wrapped in `pending(data, next(path, input))`, where `next` names the command that reports the state later.

```ts
// src/commands/order/export.ts
import { defineCommand, next, pending } from "@aclx/core";

import { exportSchema } from "../../shop.js";

export const input = {};

export default defineCommand({
  description: "Export every order to a file in the shop",
  input,
  output: exportSchema,
  execution: { effect: "write", idempotency: "none" },
  run: async ({ deps: { shop } }) => {
    const started = await shop.startExport();
    if (started.state === "ready") return started;
    return pending(started, next("order export-status", { id: started.id }));
  },
});
```

```text
$ shop order export
{"ok":true,"data":{"id":"export_3","state":"running"},"next":{"command":"shop order export-status export_3","argv":["shop","order","export-status","export_3"]},"meta":{...}}
```

Use `pending` only while the work is not finished, because the caller takes a result without `next` as finished. A command with a `plan` can use it too, but `plan` itself never returns it. The result cannot be [a Collection](collections.md). `next(path, input)` is typed by the CLI that you registered in [Register](../README.md#a-first-cli).

Wait in a command only when the caller asks for it, as with `--wait` below, since what runs the CLI may stop a command that takes long.

## Stop a Run with `--timeout` or Ctrl+C

Every command accepts `--timeout` with a unit, such as `500ms`, `30s`, `2m` or `1h`, and can be stopped by Ctrl+C or SIGTERM. You declare nothing for it. The framework then aborts `signal`, an [`AbortSignal`](https://nodejs.org/api/globals.html#class-abortsignal) that `plan`, `run` and the Dependencies factory receive. Pass it to whatever you wait for: [a client](dependencies.md#stop-requests-with-signal), `fetch`, or a timer.

```ts
// src/commands/order/export-status.ts
import { setTimeout as sleep } from "node:timers/promises";

import { defineCommand, fail } from "@aclx/core";
import { z } from "zod";

import { exportSchema } from "../../shop.js";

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
  errors: ["NOT_FOUND"],
  run: async ({ input: { id, wait }, deps: { shop }, signal }) => {
    for (;;) {
      const found = await shop.exportStatus(id);
      if (found === null) return fail("NOT_FOUND", { message: `No export has the ID ${id}` });
      if (!wait || found.state === "ready") return found;
      await sleep(ASK_AGAIN_MS, undefined, { signal });
    }
  },
});
```

```text
$ shop order export-status export_3 --wait --timeout 30s
{"ok":false,"error":{"code":"DEADLINE_EXCEEDED","message":"The limit of --timeout 30s ran out","outcome":"not_applied","recovery":{"strategy":"retry"},"details":{"timeoutMs":30000}},"meta":{...}}
```

`sleep` throws once `signal` is aborted, and that is all a `read` command needs. A command that changes something also says [what it knows about the change](failures.md#a-write-that-was-cut-off).

- **Your code has 500 ms to finish**, the disposal of the Dependencies included. When it fails in that time, the framework puts its own code in place of yours: `DEADLINE_EXCEEDED`, or `CANCELLED` with exit code 130 after Ctrl+C and 143 after SIGTERM. When it succeeds, the caller gets the result.
- **When it does not finish**, the framework answers without it and ends the process. The `outcome` is then the one of a throw. When only the disposal takes too long or throws, the result stands and gets a warning.
- **Between `plan` and `run`**, or between two pages of `--all`, nothing further is called.
- **Leave the signals to the framework.** A listener of your own that calls `process.exit` costs the caller the Envelope.
- **Code that blocks the event loop**, such as `execFileSync` or a long computation, delays all of this. Move it to a child process or a worker.
- **On Windows only Ctrl+C reaches a program.** `kill()` and `taskkill /F` end it without an Envelope, so a caller that needs an answer passes `--timeout`.

## Behind a proxy

A CLI uses the proxy that `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` name, in upper or lower case, and you declare nothing for it. That covers the sign-in, every `fetch`, and what your code sends with Node's `http` and `https`. Requests to `localhost`, `127.0.0.1` and `[::1]` never go through it. An address that does not start with `http://` or `https://` is `USER_ACTION_REQUIRED`.

- A client that brings an agent of its own, as some SDKs do, needs the proxy in its own options.
- A proxy replaces a global agent or dispatcher that your code has set before `run(cli)`. Set yours in the module of the [Dependencies](dependencies.md), which loads later.
