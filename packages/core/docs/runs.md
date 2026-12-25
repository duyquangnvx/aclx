---
title: What happens in a Run
description: The order in which the framework calls your code, where the output goes, and what a thrown error becomes.
---

# What happens in a Run

A **Run** is one invocation of a command. The framework goes through these steps and stops at the first failure:

| Step                                            | A failure here is                                                             | `outcome`                                    |
| ----------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------- |
| 1. Find the command and load its module         | `UNKNOWN_COMMAND`, or `INTERNAL` when the module throws                       | `not_started`                                |
| 2. Read and check the input and the flags       | `INVALID_INPUT` with every problem found                                      | `not_started`                                |
| 3. Check for `--yes`; skipped with `--dry-run`  | `CONFIRMATION_REQUIRED`                                                       | `not_started`                                |
| 4. Build the [Dependencies](dependencies.md)    | The code its factory returns, or `INTERNAL` when it throws                    | `not_started`                                |
| 5. Call `plan`, when the command has one        | The code it returns, or `INTERNAL` when it throws                             | `not_applied`                                |
| 6. Call `run`; skipped with `--dry-run`         | The code it returns, or `INTERNAL` when it throws                             | As returned; after a throw, see below        |
| 7. Check the result against `output`            | `INTERNAL`                                                                    | `applied`; `not_applied` on a `read` command |
| 8. Write the [files](files.md) the result holds | `ARTIFACT_WRITE_FAILED`                                                       | `applied`; `not_applied` on a `read` command |
| 9. Dispose the Dependencies, write the Envelope | `OUTPUT_LIMIT_EXCEEDED` when it is [too large](collections.md#the-size-limit) | `applied`; `not_applied` on a `read` command |

`--help`, `--schema`, `--context` and `--version` are answered before step 1 and call none of your handlers.

## Where the output goes

- **Success:** one JSON line on stdout, exit code 0, nothing on stderr. The result is under `data`, or under `plan` with `--dry-run`. A result whose [work goes on](#when-the-work-goes-on-after-the-run) has `next` too.
- **Failure:** one JSON line on stderr, a [non-zero exit code](failures.md#error-codes), nothing on stdout. This holds for a failed `--dry-run` too.
- **`--value <path>` and `--output -`:** the bare value or the file on stdout, with no Envelope.

Your code writes to neither stream. To tell the caller something beside the result, call `warn(message)`, an argument of `plan`, `run` and the Dependencies factory. It adds to `meta.warnings` in the Envelope, of a failure too.

## When the work goes on after the Run

Some commands only start the work: a service accepts a job and finishes it later. Do not wait for it in `run`, since what runs the CLI may stop a command that takes long. Return at once with the ID and the state, wrapped in `pending(data, next(path, input))`, where `next` names the command that reports the state later.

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

`order export-status` is a `read` command of its own:

```ts
// src/commands/order/export-status.ts
import { defineCommand, fail } from "@aclx/core";
import { z } from "zod";

import { exportSchema } from "../../shop.js";

export const input = {
  id: z.string().min(1).describe("The export's ID"),
};

export default defineCommand({
  description: "Say whether an export is ready",
  input,
  output: exportSchema,
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  errors: ["NOT_FOUND"],
  run: async ({ input: { id }, deps: { shop } }) => {
    const found = await shop.exportStatus(id);
    return found ?? fail("NOT_FOUND", { message: `No export has the ID ${id}` });
  },
});
```

- Use `pending` only while the work is not finished. The caller takes a result without `next` as finished.
- The data is checked and delivered like any other result, [files](files.md) included. It cannot be [a Collection](collections.md), and a `plan` cannot return `pending`.
- `next(path, input)` is typed and rendered as [in a failure](failures.md#recovery). When the framework cannot render it, the success stays, without `next` and with a `NEXT_FAILED` warning.
- `next` counts towards [the size limit](collections.md#the-size-limit). `--value` and `--output -` do not show it.

## When your code throws

Return a failure you expect with [`fail()`](failures.md), and throw for the rest. The framework catches whatever `plan`, `run` or the factory throws and reports `INTERNAL` with exit code 5. The Envelope says only `Unexpected error in <command>`. `--debug` prints the error and its stack on stderr, before the Envelope.

What a throw from `run` says about the change depends on the command:

| `execution.effect`       | `outcome` after a throw | What the caller is told                                                                                                        |
| ------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `read`                   | `not_applied`           | Nothing changed                                                                                                                |
| `write` or `destructive` | `unknown`               | It may have changed something: [check first](failures.md#recovery), or repeat with the same Idempotency key when one was given |

So a throw is right when a write was sent and its reply makes no sense. When you know that nothing changed, or that only part of it did, return `fail()` with that `outcome`.

## Execution

`execution` declares the most a command may do, whatever its input. The framework derives flags, advice and `--help` from it.

- `effect`: `read` changes nothing, `write` creates or changes something, `destructive` removes or overwrites something that cannot be restored.
- `idempotency`, on a `write` or `destructive` command, says whether repeating the call is safe: `natural` when it always is, `keyed` when it is with the same key, `none` when the caller must look first.
- `confirm` says whether the call needs `--yes`. It is `true` for `destructive` and `false` for `write` unless you set it.

Make `confirm` a function of the input only when some inputs need `--yes` and others do not, such as `(input) => input.amount > 100`. `--help` then says "requires --yes for some inputs" and `--schema` says `conditional`, so a function that always returns `true` misleads the caller.

A `keyed` command takes `--idempotency-key <key>`. `plan` and `run` receive it as `idempotencyKey`, which is `undefined` when the caller gave none. A key is 1 to 255 visible ASCII characters; anything else fails with `INVALID_INPUT` before `plan`. The framework neither requires nor remembers keys: pass it to a service that does.

The types are `Execution` and `Command` in [define.d.ts](../dist/modules/definition/define.d.ts).

## Preview with `plan`

A `write` or `destructive` command with a `plan` accepts `--dry-run`, which returns the plan and never calls `run`. Declare the plan's shape as `planOutput`.

```ts
// src/commands/coupon/purge.ts
import { defineCommand, fail } from "@aclx/core";
import { z } from "zod";

export const input = {
  campaign: z.string().min(1).describe("The campaign whose expired coupons to remove"),
};

export default defineCommand({
  description: "Remove the expired coupons of a campaign for good",
  input,
  output: z.object({ removed: z.array(z.string()) }),
  planOutput: z.object({ codes: z.array(z.string()).describe("The coupons to remove") }),
  execution: { effect: "destructive", idempotency: "natural" },
  cli: { positional: ["campaign"] },
  errors: ["NOT_FOUND"],
  plan: async ({ input: { campaign }, deps: { shop } }) => {
    const codes = await shop.expiredCoupons(campaign);
    if (codes === null) {
      return fail("NOT_FOUND", { message: `No campaign is called ${campaign}` });
    }
    return { codes };
  },
  run: async ({ plan, deps: { shop } }) => {
    await shop.removeCoupons(plan.codes);
    return { removed: plan.codes };
  },
});
```

```text
$ shop coupon purge summer --dry-run
{"ok":true,"plan":{"codes":["SUN10","SEA20"]},"meta":{...}}
```

**`plan` runs in every Run, not only with `--dry-run`.** In a real Run it runs after the `--yes` check and right before `run`, which receives its result as `plan`. It is not told which kind of Run it is in, and it needs no way to find out:

- Do the lookups and the checks in `plan`, and only the change in `run`. `run` then acts on `plan` instead of looking everything up again, so a real Run costs no extra request.
- Return `fail()` from `plan` for whatever would make the real Run fail. `run` is not called, the failure has the same form in both kinds of Run, and its `outcome` is always `not_applied`.
- Change nothing in `plan`.
- Let `run` still handle a refusal of the change itself, since the state can move between the two.
