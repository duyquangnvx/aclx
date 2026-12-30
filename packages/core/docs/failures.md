---
title: Report a failure
description: Return fail() with the right Error code and outcome, name the next command, report wrong input, and know what a throw becomes.
---

# Report a failure

A handler returns `fail(code, options)` for a failure it expects. The command lists the codes it returns in `errors`; a code that is missing there is a type error. For a request to an HTTP service, [`httpFail`](http.md) reports all but the refusals.

```ts
// src/commands/order/sales.ts
import { defineCommand, fail } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

export const input = {
  from: z.iso.date().describe("The first day, such as 2026-03-01"),
  to: z.iso.date().describe("The last day"),
};

export default defineCommand({
  description: "Add up what was sold in a period",
  input,
  output: z.object({ total: z.number() }),
  execution: { effect: "read" },
  errors: [...HTTP_ERRORS, "USER_ACTION_REQUIRED"],
  run: async ({ input: { from, to }, deps: { service } }) => {
    if (to < from) {
      return fail("INVALID_INPUT", {
        issues: [{ path: ["to"], message: `Expected ${from}, the first day, or a later one` }],
      });
    }
    const sales = await service.read({
      path: ["sales"],
      query: { from, to },
      reply: z.object({ total: z.number() }),
      refusals: [402],
    });
    if (sales.ok) return sales.value;
    if (sales.reason !== "refused") return httpFail(sales);
    return fail("USER_ACTION_REQUIRED", {
      message: "Sales need the plan Pro. Ask the user to change the plan of the shop",
    });
  },
});
```

```text
$ shop order sales --from 2026-03-01 --to 2026-02-01
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid input for order sales","outcome":"not_applied","recovery":{"strategy":"correct_input"},"issues":[{"path":["to"],"kind":"invalid","message":"--to: Expected 2026-03-01, the first day, or a later one"}]},"meta":{...}}
```

`plan` and [the Dependencies factory](connect.md#the-factory) return `fail()` too. Let TypeScript infer what a helper that calls `fail()` returns.

## Error codes

These are the codes your code can return, with the default advice to the caller:

| Code                   | Return it when                                                | Also give                     | Exit code | Strategy        |
| ---------------------- | ------------------------------------------------------------- | ----------------------------- | --------- | --------------- |
| `NOT_FOUND`            | The thing the input names does not exist                      |                               | 1         | `none`          |
| `AMBIGUOUS`            | The input matches several things                              | `candidates`, their names     | 1         | `correct_input` |
| `CONFLICT`             | The current state does not allow it                           |                               | 1         | `reconcile`     |
| `USER_ACTION_REQUIRED` | A person must do something first, such as pay a bill          |                               | 1         | `manual`        |
| `INVALID_INPUT`        | The input is wrong in a way only your code can tell           | only [`issues`](#wrong-input) | 2         | `correct_input` |
| `AUTH_REQUIRED`        | There are no credentials, or the service does not accept them |                               | 3         | `manual`        |
| `PERMISSION_DENIED`    | The credentials are fine, but do not allow this               |                               | 3         | `manual`        |
| `RATE_LIMITED`         | The service asks to wait                                      | `retryAfterMs`, or `null`     | 4         | `retry`         |
| `UNAVAILABLE`          | A service timed out, could not be reached or is down          | `cause`, which says which     | 4         | `retry`         |

Every code but `INVALID_INPUT` goes in `errors`, and takes these options:

- **`message`** names the thing and says what to do, since the caller reads it to decide. Each code has a default.
- **`outcome`** says [what the call changed](#outcome).
- **`strategy`** replaces [the advice](#recovery), as for a `CONFLICT` that other input solves: `correct_input`.
- **`command: next(path, input)`** names the exact command to run next. Both are typed by the CLI that you registered in [Register](../README.md#a-first-cli). The framework renders it as a shell line and as `argv`, and never runs it.

## Outcome

`fail()` reports `not_applied` unless you say otherwise.

- **`not_applied`:** nothing changed, because the request was refused or never left. It is the only one on a `read` command and in a `plan`.
- **`unknown`:** the request was sent and no usable answer came.
- **`partial`:** some of several changes were made. Say in the message which, and what is left to do.
- **`applied`:** the change was made, and something after it failed.

## Recovery

The framework derives `recovery.strategy`, its advice to the caller:

- **Nothing changed:** the strategy of the code, as in the table above.
- **Something may have changed:** `retry_same_key` when the caller gave an Idempotency key, and else `reconcile`, which means to look at the current state before anything else. A command that is `natural` keeps the strategy of the code, since a repeat is safe.

`manual` means that a person has to act, and `none` that a repeat does not help.

## Wrong input

[The schema of the input](commands.md#input) checks what it can express. For the rest, such as a rule across two fields or one that needs the service, return `INVALID_INPUT` with an issue for each problem, as `order sales` does.

`path` leads to a field of the input, so it is never empty, and may go on below it, as in `["steps", 0, "name"]`. The framework puts the field's flag before your message. On a paginated list, `{ flag: "cursor", message }` is about [the caller's cursor](collections.md#pages).

- **For a mistake inside a file**, the path ends at the file's field. Name the place in the message, such as `line 3, column name: Expected a name`.
- **When there can be thousands of issues**, return the first ones and say in a last one how many more there are.
- **For an ID that is well formed and leads to nothing**, return `NOT_FOUND`.

## When your code throws

Return a failure you expect, and throw for the rest. A throw is `INTERNAL` with exit code 5. The Envelope says only `Unexpected error in <command>`, and `--debug` prints the error and its stack on stderr.

After a throw from `run`, the `outcome` is `not_applied` on a `read` command and `unknown` on any other. So a throw is right when a write was sent and its reply makes no sense. When you know that nothing changed, or that only a part did, return `fail()` with that `outcome`.

**Await everything you start, and requests that run at the same time together, with `Promise.all`.** With `await stock; await price`, `price` can fail while only `stock` is awaited. Such an **Uncaught error** is `INTERNAL`, even when your handler then returns a success.

## What the framework reports itself

A **Run** is one invocation of a command. It goes through these steps and stops at the first failure:

1. Check the input and the flags. `INVALID_INPUT` names every problem found.
2. Choose [the Profile](accounts.md#which-profile-a-command-uses), and ask for `--yes` with `CONFIRMATION_REQUIRED`. `--dry-run` needs none.
3. Check [the Settings](connect.md#settings), then [the sign-in](accounts.md#when-a-command-has-no-sign-in).
4. Build the Dependencies.
5. Call `plan`, then `run`.
6. Check the result against `output`, and write [the files](files.md) it holds.

A failure before step 5 is `not_started`. One in step 6 is `applied`, or `not_applied` on a `read` command.

A stopped Run is `DEADLINE_EXCEEDED` or `CANCELLED`; see [long-work.md](long-work.md#when-the-run-is-stopped). When nobody reads stdout any more, as after `| head -5`, it is `STDOUT_CLOSED` with exit code 141. `--schema` without a command lists every code.
