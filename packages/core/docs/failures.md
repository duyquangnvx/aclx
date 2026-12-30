---
title: Report a failure
description: Return fail() with the right Error code and outcome, so that the caller knows what changed and what to do next.
---

# Report a failure

A handler returns `fail(code, options)` for a failure it expects. The command lists the codes it returns in `errors`; a code that is missing there is a type error. For a request to an HTTP service, [`httpFail`](http.md#failures) chooses all of this for you.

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
  errors: ["NOT_FOUND", "CONFLICT", "UNAVAILABLE"],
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

`plan` and the [Dependencies factory](dependencies.md) return `fail()` too. Let TypeScript infer what a helper that calls `fail()` returns.

## Error codes

These are the codes your code can return. `AMBIGUOUS`, `RATE_LIMITED` and `UNAVAILABLE` take details, which `fail()` requires beside the options.

| Code                   | Return it when                                                           | Exit code | The code's own strategy |
| ---------------------- | ------------------------------------------------------------------------ | --------- | ----------------------- |
| `NOT_FOUND`            | The thing the input names does not exist                                 | 1         | `none`                  |
| `AMBIGUOUS`            | The input matches several things; name them as `candidates`              | 1         | `correct_input`         |
| `CONFLICT`             | The current state does not allow it                                      | 1         | `reconcile`             |
| `USER_ACTION_REQUIRED` | A person must do something first, such as accept terms or pay a bill     | 1         | `manual`                |
| `INVALID_INPUT`        | The input is wrong in a way [only your code can tell](#invalid-input)    | 2         | `correct_input`         |
| `AUTH_REQUIRED`        | There are no credentials, or the service does not accept them            | 3         | `manual`                |
| `PERMISSION_DENIED`    | The credentials are fine, but do not allow this                          | 3         | `manual`                |
| `RATE_LIMITED`         | The service asks to wait; `retryAfterMs` is `null` when it names no time | 4         | `retry`                 |
| `UNAVAILABLE`          | A service timed out, could not be reached or is down; `cause` says which | 4         | `retry`                 |

The framework alone reports the others, such as `CONFIRMATION_REQUIRED` and `INTERNAL`. There is no `fail("INTERNAL")`: [throw](runs.md#when-your-code-throws) instead. `--schema` without a command lists every code.

Each code has a default message. Pass a `message` that names the thing and says what to do, since the caller reads it to decide.

## Outcome

`outcome` says what the call changed. `fail()` reports `not_applied` unless you say otherwise.

- **`not_applied`:** nothing changed, because the request was refused or never left. It is the only one on a `read` command and in a `plan`.
- **`unknown`:** the request was sent and no usable answer came.
- **`partial`:** some of several changes were made. Say in the message which, and what is left to do.
- **`applied`:** the change was made, and something after it failed.

**The default is wrong for a write whose reply was lost**, because it tells the caller that a repeat is safe. In a client of your own, decide where you catch the network error, which is where you still know whether the request was sent.

## Recovery

The framework derives `recovery.strategy`, its advice to the caller:

- **Nothing changed:** the code's own strategy, as in the table above.
- **Something may have changed:** `retry_same_key` when the caller gave an Idempotency key, and else `reconcile`, which means to look at the current state before anything else. A command that is `natural` keeps the code's own strategy, since a repeat is safe.

`manual` means that a person has to act, and `none` that a repeat does not help.

- Pass `strategy` when you know better, as `refund` does for a `CONFLICT` that a smaller amount solves.
- Pass `command: next(path, input)` to name the exact command to run next. Both are typed by the CLI that you registered in [Register](../README.md#a-first-cli). The framework renders it as a shell line and as `argv`, and never runs it.

## A write that was cut off

When [`--timeout` runs out or Ctrl+C stops the Run](runs.md#stop-a-run-with---timeout-or-ctrlc), `signal` ends the request that your handler waits for. Report it as you report any lost reply, as `refund` does without a line of its own:

```text
$ shop order refund order_7 --amount 20 --yes --timeout 30s
{"ok":false,"error":{"code":"DEADLINE_EXCEEDED","message":"The limit of --timeout 30s ran out. The connection closed before the shop replied","outcome":"unknown","recovery":{"strategy":"reconcile","command":"shop order get order_7","argv":["shop","order","get","order_7"]},"details":{"timeoutMs":30000}},"meta":{...}}
```

The framework puts in its own code, and keeps your `outcome`, your `command` and your `message`, after its own sentence. When the handler throws instead, or does not return in time, a command that changes something reports `unknown` and suggests nothing.

## Invalid input

[The schema of the input](commands.md#input) checks what it can express. For the rest, such as a rule across two fields or one that needs the service, return `INVALID_INPUT` with an issue for each problem. No command declares this code.

```ts
// src/period.ts
import { fail } from "@aclx/core";

export function wrongPeriod(from: string) {
  return fail("INVALID_INPUT", {
    issues: [{ path: ["to"], message: `Expected ${from}, the first day, or a later one` }],
  });
}
```

`path` leads to the field in the input, and may go on below it, as in `["steps", 0, "name"]`. The framework puts the field's flag before your message: `--to: Expected 2026-03-01, the first day, or a later one`. On a paginated list, `{ flag: "cursor", message }` is about [the caller's cursor](collections.md).

- **For a mistake inside a file**, the path ends at the file's field. Name the place in the message, such as `line 3, column name: Expected a name`.
- **When there can be thousands of issues**, return the first ones and say in a last one how many more there are.
- **For an ID that is well formed and leads to nothing**, return `NOT_FOUND`.
