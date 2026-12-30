---
title: Report a failure
description: Return fail() with the right Error code and outcome, so that the caller knows what changed and what to do next.
---

# Report a failure

A handler returns `fail(code, options)` for a failure it expects. The command lists the codes it returns in `errors`; a code that is missing there is a type error.

```ts
// src/commands/order/refund.ts
import { defineCommand, fail, next } from "@aclx/core";
import { z } from "zod";

import { orderIdSchema } from "../../shop.js";

export const input = {
  id: orderIdSchema.describe("The order's ID"),
  amount: z.number().positive().describe("How much to pay back"),
};

export default defineCommand({
  description: "Pay money back for an order",
  input,
  output: z.object({ refundId: z.string() }),
  execution: { effect: "write", idempotency: "keyed", confirm: true },
  cli: { positional: ["id"] },
  errors: ["NOT_FOUND", "CONFLICT", "RATE_LIMITED", "UNAVAILABLE"],
  run: async ({ input: { id, amount }, idempotencyKey, deps: { shop } }) => {
    const refund = await shop.refund(id, amount, idempotencyKey);
    if (refund.ok) return { refundId: refund.value };
    switch (refund.reason) {
      case "no-order":
        return fail("NOT_FOUND", { message: `No order has the ID ${id}` });
      case "too-much":
        return fail("CONFLICT", {
          message: `The order ${id} has only ${refund.left} left to pay back`,
          strategy: "correct_input",
        });
      case "too-many-requests":
        return fail("RATE_LIMITED", { retryAfterMs: refund.retryAfterMs });
      case "no-reply":
        return fail("UNAVAILABLE", {
          cause: "network",
          message: "The connection closed before the shop replied",
          outcome: "unknown",
          command: next("order get", { id }),
        });
    }
  },
});
```

When the reply is lost and the caller gave no key, stderr holds:

```text
{"ok":false,"error":{"code":"UNAVAILABLE","message":"The connection closed before the shop replied","outcome":"unknown","recovery":{"strategy":"reconcile","command":"shop order get order_7","argv":["shop","order","get","order_7"]},"details":{"cause":"network"}},"meta":{...}}
```

With a key, `recovery` is `{"strategy":"retry_same_key"}`: the next call is the same one, so the framework leaves out your `command`.

`plan` and the [Dependencies factory](dependencies.md) return `fail()` too. The factory declares its codes in `defineCli`, and a handler may return those without declaring them again.

## Error codes

These are the codes your code can return. Some take details, which `fail()` requires beside the options: see `ErrorCode` and `CatalogError` in [catalog.d.ts](../dist/modules/envelope/catalog.d.ts).

| Code                   | Return it when                                                                   | Exit code | The code's own strategy |
| ---------------------- | -------------------------------------------------------------------------------- | --------- | ----------------------- |
| `NOT_FOUND`            | The thing the input names does not exist                                         | 1         | `none`                  |
| `AMBIGUOUS`            | The input matches several things; name them as candidates                        | 1         | `correct_input`         |
| `CONFLICT`             | The current state does not allow it                                              | 1         | `reconcile`             |
| `USER_ACTION_REQUIRED` | A person must do something first, such as accept terms or pay a bill             | 1         | `manual`                |
| `INVALID_INPUT`        | The input is wrong in a way only your code can tell; [see below](#invalid-input) | 2         | `correct_input`         |
| `AUTH_REQUIRED`        | There are no credentials, or the service does not accept them                    | 3         | `manual`                |
| `PERMISSION_DENIED`    | The credentials are fine, but do not allow this                                  | 3         | `manual`                |
| `RATE_LIMITED`         | The service asks to wait; `retryAfterMs` is `null` when it names no time         | 4         | `retry`                 |
| `UNAVAILABLE`          | A service timed out, could not be reached or is down                             | 4         | `retry`                 |

The framework reports five of these too: `USER_ACTION_REQUIRED` for [a Setting that is missing or wrong](settings.md#when-a-setting-is-missing-or-wrong), [a proxy](runs.md#behind-a-proxy) whose address cannot be used, or [a server](signing-in.md#the-token-goes-to-one-server) that has to be corrected before anyone can sign in, `AMBIGUOUS` and `NOT_FOUND` when it cannot [choose the Profile](settings.md#choose-the-profile), `AUTH_REQUIRED` for [a missing sign-in](signing-in.md), and `UNAVAILABLE` when it could not [renew the token](signing-in.md#how-long-a-sign-in-lasts). For the Settings, the Profile and the proxy the `outcome` is `not_started`, which a handler never reports. The framework alone reports the others: `UNKNOWN_COMMAND`, `CONFIRMATION_REQUIRED` and `OUTPUT_LIMIT_EXCEEDED` (exit code 2), `DEADLINE_EXCEEDED` (exit code 4), `CANCELLED` (exit code 130 after Ctrl+C, 143 after SIGTERM), `STDOUT_CLOSED` ([exit code 141](runs.md#when-stdout-cannot-be-written)), `INTERNAL` and `ARTIFACT_WRITE_FAILED` (exit code 5). There is no `fail("INTERNAL")`: [throw](runs.md#when-your-code-throws) instead. `--schema` without a command lists every code with its `details` and its `exitCodes`.

`UNAVAILABLE` with the cause `timeout` and `DEADLINE_EXCEEDED` are about different limits. Return the first when the service did not answer within the limit of your client. The framework reports the second when the caller's [`--timeout`](runs.md#limit-a-run-with---timeout) ran out.

For a request to an HTTP service, [`httpFail`](http.md#failures) chooses the code, the details, the message and the `outcome`.

Each code has a default message. Pass a `message` that names the thing and says what to do, since the caller reads it to decide.

## Outcome

`outcome` says what the call changed. `fail()` reports `not_applied` unless you say otherwise.

| `outcome`     | Use it when                                                                       |
| ------------- | --------------------------------------------------------------------------------- |
| `not_applied` | Nothing changed: the request was refused, or never left                           |
| `unknown`     | The request was sent and no usable answer came: a timeout or a dropped connection |
| `partial`     | Some of several changes were made; say in the message which                       |
| `applied`     | The change was made and something after it failed                                 |

The default is wrong for a write whose reply was lost, because it tells the caller that a repeat is safe. [The HTTP client](http.md#failures) decides it for its requests. In a client of your own, decide where you catch the network error, which is where you still know whether the request was sent.

On a `read` command and in a `plan`, `not_applied` is the only one there is.

## A write that was cut off

When [`--timeout`](runs.md#limit-a-run-with---timeout) runs out, or [Ctrl+C or SIGTERM](runs.md#ctrlc-and-sigterm) stops the Run, `signal` ends the request your handler waits for. Report it as you report a lost reply, with any code the command declares. `refund` above does so without a line of its own, because [its client](dependencies.md#stop-requests-with-signal) returns `no-reply` for both, and `httpFail` does the same for the HTTP client:

```text
$ shop order refund order_7 --amount 20 --yes --timeout 30s
{"ok":false,"error":{"code":"DEADLINE_EXCEEDED","message":"The limit of --timeout 30s ran out. The connection closed before the shop replied","outcome":"unknown","recovery":{"strategy":"reconcile","command":"shop order get order_7","argv":["shop","order","get","order_7"]},"details":{"timeoutMs":30000}},"meta":{...}}
```

After Ctrl+C the code is `CANCELLED` and the message starts with `SIGINT interrupted the Run`. The rest is the same.

The framework replaces the code, its details and the strategy. It keeps the rest of what you returned:

- **`outcome`**, `unknown` here. Return `partial` when an earlier step was done, and `not_applied` when the request never left.
- **`message`**, after the framework's own sentence. Name what was created, so that the caller can finish the work.
- **`command`**, the check to run next.

`fail("UNAVAILABLE", ...)` still needs a `cause` here. Any will do, since the framework puts the `details` of the Timeout or the signal in its place.

When your handler throws instead, or has not returned [500 ms later](runs.md#after-a-run-is-stopped), a `write` or `destructive` command reports `unknown` and suggests no command.

## Recovery

The framework derives `recovery.strategy`, its advice to the caller:

| `outcome`                         | The command's Idempotency | Strategy                                                                            |
| --------------------------------- | ------------------------- | ----------------------------------------------------------------------------------- |
| `not_applied`                     | any                       | The code's own, see above                                                           |
| `unknown`, `partial` or `applied` | `natural`                 | The code's own; `reconcile` for `INTERNAL`, `ARTIFACT_WRITE_FAILED` and `CANCELLED` |
| `unknown`, `partial` or `applied` | `keyed`, with a key given | `retry_same_key`                                                                    |
| `unknown`, `partial` or `applied` | `keyed` without a key     | `reconcile`                                                                         |
| `unknown`, `partial` or `applied` | `none`                    | `reconcile`                                                                         |

For `DEADLINE_EXCEEDED` the code's own strategy is `retry`: repeat the call, with a longer `--timeout` if it needs one. For `STDOUT_CLOSED` it is `retry` too: repeat the call, with a reader that stays. For `CANCELLED` it is `none`: someone stopped the Run on purpose.

- `reconcile` means: look at the current state before you do anything else.
- `manual` means: a person has to act.
- `none` means: repeating the call does not help. Go by the message and `outcome`.

Pass `strategy` when you know better, as `refund` does for a `CONFLICT` that a smaller amount solves. `retry` is a type error when something may have changed and the Idempotency is not `natural`. `manual` does not replace `retry_same_key`, because a caller that drops its key could make the change twice. Say in the message what a person has to do.

Pass `command: next(path, input)` to name the exact command to run next. The path and the input are typed by the CLI you registered in [Register](../README.md#a-first-cli). The framework renders it as a shell line and as `argv`, and never runs it. When it cannot render it, the failure stays, without the command and with a `NEXT_FAILED` warning.

## Invalid input

The framework checks the input against its schema before it calls you, so put every rule there that the schema can express. The form of an ID is one: `orderIdSchema`, in [the client](dependencies.md#the-client), is a `z.string().regex(...)` with a message, and every command that takes an order's ID uses it.

```ts
// src/commands/order/get.ts
import { defineCommand, fail } from "@aclx/core";

import { orderIdSchema, orderSchema } from "../../shop.js";

export const input = {
  id: orderIdSchema.describe("The order's ID"),
};

export default defineCommand({
  description: "Read one order",
  input,
  output: orderSchema,
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  examples: [{ description: "Read an order by its ID", input: { id: "order_7" } }],
  errors: ["NOT_FOUND"],
  run: async ({ input: { id }, deps: { shop } }) => {
    const order = await shop.order(id);
    return order ?? fail("NOT_FOUND", { message: `No order has the ID ${id}` });
  },
});
```

An ID of another form fails with `INVALID_INPUT` before the Dependencies are built. `--schema` shows a `.regex()` or `.max()` to the caller, but not a `.refine()`.

For what only your code can judge, such as a rule across two fields or one that needs the service, return `INVALID_INPUT` with an issue for each problem. No command declares this code.

```ts
// src/commands/order/total.ts
import { defineCommand, fail } from "@aclx/core";
import { z } from "zod";

export const input = {
  from: z.iso.date().describe("The first day"),
  to: z.iso.date().describe("The last day"),
};

export default defineCommand({
  description: "Add up the orders of a period",
  input,
  output: z.object({ total: z.number() }),
  execution: { effect: "read" },
  run: async ({ input: { from, to }, deps: { shop } }) => {
    if (to < from) {
      return fail("INVALID_INPUT", {
        issues: [{ path: ["to"], message: `Expected ${from}, the first day, or a later one` }],
      });
    }
    return { total: await shop.total(from, to) };
  },
});
```

`path` leads to the field in the input. The framework puts the field's flag or argument before your message: `--to: Expected 2026-03-01, the first day, or a later one`. On a paginated list, `{ flag: "cursor", message }` is about [the caller's cursor](collections.md).

The path may go on below the field, as in `["steps", 0, "name"]`, for as long as the input's schema does. It ends at a `t.file()` or `t.image()` field, because what the caller gives there is a path. For a mistake inside the file, name the place in the message, such as `line 3, column name: Expected a name`. TypeScript checks only the first part. A path that the schema does not have ends the Run in `INTERNAL`, and `--debug` shows which one it was.

The caller gets every issue you return, since [the size limit](collections.md#the-size-limit) is only for stdout. When a file can hold thousands of mistakes, return the first ones and say in a last issue how many more there are.

This is for a value the caller typed wrong. For an ID that is well formed and leads to nothing, return `NOT_FOUND`.

## Failures from a helper

Let TypeScript infer what a function that calls `fail()` returns. When you have to write the type down, use `Failed<Code, Outcome>` and `InvalidInput<Field>` from [fail.d.ts](../dist/modules/envelope/fail.d.ts).

## Several changes over HTTP

A request of [the HTTP client](http.md#after-a-change) that fails after another one has changed something is `partial` when a part of the change is missing. The text names what was made and says what is left to do:

```ts
// src/attach-form.ts
import { fail, next } from "@aclx/core";
import { type HttpClient, httpFail } from "@aclx/core/http";

import { orderSchema } from "./shop.js";

export async function attachForm(service: HttpClient, id: string, form: Blob) {
  const attached = await service.write({
    method: "PUT",
    path: ["orders", id, "form"],
    body: form,
    reply: orderSchema,
    refusals: [413],
  });
  if (attached.ok) return attached.value;

  const partial = `Placed the order ${id}. Its form is not known to be attached.`;
  const command = next("order get", { id });
  if (attached.reason !== "refused") return httpFail(attached, { partial, command });
  const message = `${partial} ${attached.message}`;
  return fail("CONFLICT", { message, outcome: "partial", command });
}
```

- **List every refusal that the service documents** for a request after a change. One that is not listed [ends in `INTERNAL`](http.md#failures), which cannot name what was made.
- **Write the `outcome` of such a refusal yourself**, as above. The one of the failure is about that request alone, so it is `not_applied`.
- **Call a step done only when its request was `ok`.** The message of the failure says whether the last one may have been carried out.
- **Read the files before the first request** when they fit in memory. When one cannot be read later, the Run ends in `INTERNAL` too.
- **In a loop**, `undefined` stands for nothing changed yet: `partial: made.length === 0 ? undefined : "Placed the orders " + made.join(", ") + "."`.

## Errors of another form

The HTTP client reads the errors of a service as [problem documents](http.md#refusals). For any other form give it a `readError`, which gets the bytes and the headers of a refusal, and returns its `name` and its `message`, each of them optional. Without a name the status counts. When the body has another form than you expect, let it throw.

```ts
// src/errors.ts
import { z } from "zod";

const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export function readError(body: Uint8Array): { readonly name: string; readonly message: string } {
  const { error } = errorSchema.parse(JSON.parse(new TextDecoder().decode(body)));
  return { name: error.code, message: error.message };
}
```

With `createHttpClient({ readError, ... })` a request lists `refusals: ["out_of_stock"]`.
