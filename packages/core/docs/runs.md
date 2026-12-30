---
title: What happens in a Run
description: The order in which the framework calls your code, where the output goes, what a thrown error becomes, how --timeout and Ctrl+C stop a Run, which proxy its requests use, and when the process ends.
---

# What happens in a Run

A **Run** is one invocation of a command. The framework goes through these steps and stops at the first failure:

| Step                                                                               | A failure here is                                                                                                                                                                                                     | `outcome`                                    |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 1. Find the command and load its module                                            | `UNKNOWN_COMMAND`, or `INTERNAL` when the module throws                                                                                                                                                               | `not_started`                                |
| 2. Read and check the input and the flags                                          | `INVALID_INPUT` with every problem found                                                                                                                                                                              | `not_started`                                |
| 3. Choose the [Profile](settings.md#choose-the-profile), when the CLI has Settings | `AMBIGUOUS`, `NOT_FOUND`, or `USER_ACTION_REQUIRED` when the Profiles cannot be read or [a token](signing-in.md#a-token-for-one-call) is set beside one                                                               | `not_started`                                |
| 4. Read the [proxy](#behind-a-proxy) in the environment                            | `USER_ACTION_REQUIRED` when its address cannot be used                                                                                                                                                                | `not_started`                                |
| 5. Check for `--yes`; skipped with `--dry-run`                                     | `CONFIRMATION_REQUIRED`                                                                                                                                                                                               | `not_started`                                |
| 6. Read the [Settings](settings.md)                                                | `USER_ACTION_REQUIRED` with every problem found                                                                                                                                                                       | `not_started`                                |
| 7. Check [the sign-in](signing-in.md)                                              | `AUTH_REQUIRED`, or `USER_ACTION_REQUIRED` when [the server](signing-in.md#the-token-goes-to-one-server) needs a change first. Also `UNAVAILABLE` when [it cannot be renewed](signing-in.md#how-long-a-sign-in-lasts) | `not_started`                                |
| 8. Build the [Dependencies](dependencies.md)                                       | The code its factory returns, or `INTERNAL` when it throws                                                                                                                                                            | `not_started`                                |
| 9. Call `plan`, when the command has one                                           | The code it returns, or `INTERNAL` when it throws                                                                                                                                                                     | `not_applied`                                |
| 10. Call `run`; skipped with `--dry-run`                                           | The code it returns, or `INTERNAL` when it throws                                                                                                                                                                     | As returned; after a throw, see below        |
| 11. Check the result against `output`                                              | `INTERNAL`                                                                                                                                                                                                            | `applied`; `not_applied` on a `read` command |
| 12. Write the [files](files.md) the result holds                                   | `ARTIFACT_WRITE_FAILED`                                                                                                                                                                                               | `applied`; `not_applied` on a `read` command |
| 13. Dispose the Dependencies, write the Envelope                                   | `OUTPUT_LIMIT_EXCEEDED` when it is [too large](collections.md#the-size-limit)                                                                                                                                         | `applied`; `not_applied` on a `read` command |

`--help`, `--schema`, `--context` and `--version` are answered before step 1 and call none of your handlers. At any step a Run can also be stopped: by its [`--timeout`](#limit-a-run-with---timeout) with `DEADLINE_EXCEEDED`, by [Ctrl+C or SIGTERM](#ctrlc-and-sigterm) with `CANCELLED`, or by [an error that nobody handles](#an-error-that-nobody-handles) with `INTERNAL`.

## Where the output goes

- **Success:** one JSON line on stdout, exit code 0, nothing on stderr. The result is under `data`, or under `plan` with `--dry-run`. A result whose [work goes on](#when-the-work-goes-on-after-the-run) has `next` too.
- **Failure:** one JSON line on stderr, a [non-zero exit code](failures.md#error-codes), nothing on stdout. This holds for a failed `--dry-run` too. With `--output -` a stream that fails, or a Run that is [stopped](#after-a-run-is-stopped), can leave a part of the file or list on stdout, so the caller has to look at the exit code.
- **Nobody reads stdout any more:** exit code 141, see [below](#when-stdout-cannot-be-written).
- **`--value <path>` and `--output -`:** the bare value or the file on stdout, with no Envelope. `--value` is for a single result: with [a Collection](collections.md) it is `INVALID_INPUT`, and the caller reads the Envelope or takes `--output -`.

Your code writes to neither stream. To tell the caller something beside the result, call `warn(message)`, an argument of `plan`, `run` and the Dependencies factory. It adds to `meta.warnings` in the Envelope, of a failure too.

### When stdout cannot be written

In `shop order list --all --output - | head -5`, `head` leaves before the list ends. In `shop order create ... | jq .data.id` on a machine without `jq`, nobody ever reads. You declare nothing for this:

- **The exit code is 141**, as a shell reports it for any program that loses its reader. `--help` and the other flags that describe the CLI do the same.
- **stderr stays empty when nothing changed:** on a `read` command and with `--dry-run`.
- **On another command the failure `STDOUT_CLOSED` is on stderr**, with `outcome: "applied"`. It keeps the caller from creating the order a second time. Without it, only the missing `jq` would show.
- **A stream that is being sent is stopped**, [as after Ctrl+C](#after-a-run-is-stopped): `signal` is aborted, and nothing more is sent. The framework notices a lost reader only when it writes, so a stream that yields nothing goes on.
- **Any other problem with stdout**, such as a full disk behind `--output - > orders.jsonl`, is `ARTIFACT_WRITE_FAILED` on stderr, as with `--output <path>`.

When stderr is the stream that cannot be written, the exit code stays that of the answer.

## When the work goes on after the Run

Some commands only start the work: a service accepts a job and finishes it later. Do not wait for it in `run`, since what runs the CLI may stop a command that takes long. Return at once with the ID and the state, wrapped in `pending(data, next(path, input))`, where `next` names the command that reports the state later. Waiting is right when the caller asks for it, with a command such as [`export-wait`](#limit-a-run-with---timeout) or an input field of its own, such as `--wait`.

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

Return a failure you expect with [`fail()`](failures.md), and throw for the rest. The framework catches whatever `plan`, `run` or the factory throws and reports `INTERNAL` with exit code 5, or the code of what stopped the Run when it [was stopped](#after-a-run-is-stopped) before. The Envelope says only `Unexpected error in <command>`. `--debug` prints the error and its stack on stderr, before the Envelope. An error of `token()` that your code lets through keeps [its own code](signing-in.md#a-command-that-needs-no-account).

What a throw from `run` says about the change depends on the command:

| `execution.effect`       | `outcome` after a throw | What the caller is told                                                                                                        |
| ------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `read`                   | `not_applied`           | Nothing changed                                                                                                                |
| `write` or `destructive` | `unknown`               | It may have changed something: [check first](failures.md#recovery), or repeat with the same Idempotency key when one was given |

So a throw is right when a write was sent and its reply makes no sense. When you know that nothing changed, or that only part of it did, return `fail()` with that `outcome`.

### An error that nobody handles

Some errors never reach the framework through your handler: a promise that rejects while nothing awaits it, an `error` event without a listener, a throw in a timer callback. With two requests under way, `await stock; await price` is enough: `price` can fail while only `stock` is awaited. Node would end the process for such an error. The framework treats it as a throw:

- It [stops the Run](#after-a-run-is-stopped) and reports `INTERNAL`, with the `outcome` of a throw. `--debug` prints the error.
- **A success your handler returns after that is `INTERNAL` too**, since what failed may be a write you forgot to await. That includes a promise that had failed by the time you return. A `fail()` keeps its `outcome`, its message and its suggested command.
- **While the Dependencies are disposed**, the result stands, a failure included, with an `UNCAUGHT_ERROR` warning.
- **After the Envelope is written**, the error ends the process and changes neither the Envelope nor the exit code. The caller does not learn of it, so wait for everything you start before you return.

Await such promises together, with `await Promise.all([stock, price])`. A [test](testing.md) fails on an error that nobody handles.

## Limit a Run with `--timeout`

Every command accepts `--timeout`, and you declare nothing for it. The value is a whole number with a unit: `500ms`, `30s`, `2m` or `1h`. Any other form is `INVALID_INPUT`. Without the flag a Run has no limit.

The time starts with step 1 of the Run. When it is up, the framework aborts `signal`, an [`AbortSignal`](https://nodejs.org/api/globals.html#class-abortsignal) that `plan`, `run` and the Dependencies factory receive. Pass it to whatever you wait for: [a client](dependencies.md#stop-requests-with-signal), `fetch`, or a timer.

```ts
// src/commands/order/export-wait.ts
import { setTimeout as sleep } from "node:timers/promises";

import { defineCommand, fail } from "@aclx/core";
import { z } from "zod";

import { exportSchema } from "../../shop.js";

const ASK_AGAIN_MS = 2000;

export const input = {
  id: z.string().min(1).describe("The export's ID"),
};

export default defineCommand({
  description: "Wait until an export is ready",
  input,
  output: exportSchema,
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  errors: ["NOT_FOUND"],
  run: async ({ input: { id }, deps: { shop }, signal }) => {
    for (;;) {
      const found = await shop.exportStatus(id);
      if (found === null) return fail("NOT_FOUND", { message: `No export has the ID ${id}` });
      if (found.state === "ready") return found;
      await sleep(ASK_AGAIN_MS, undefined, { signal });
    }
  },
});
```

```text
$ shop order export-wait export_3 --timeout 30s
{"ok":false,"error":{"code":"DEADLINE_EXCEEDED","message":"The limit of --timeout 30s ran out","outcome":"not_applied","recovery":{"strategy":"retry"},"details":{"timeoutMs":30000}},"meta":{...}}
```

`sleep` throws once `signal` is aborted, and that is all this command needs: it changes nothing. A request that fails ends the wait and is reported like any other failure, and the caller goes on waiting by repeating the command. A command that changes something says [what it knows about the change](failures.md#a-write-that-was-cut-off).

## Ctrl+C and SIGTERM

Ctrl+C (SIGINT) and SIGTERM stop a Run in the same way, and you declare nothing for them. The framework aborts the same `signal`, so a handler that follows it for `--timeout` needs nothing more:

```text
$ shop order export-wait export_3
^C{"ok":false,"error":{"code":"CANCELLED","message":"SIGINT interrupted the Run","outcome":"not_applied","recovery":{"strategy":"none"},"details":{"signal":"SIGINT"}},"meta":{...}}
```

- The exit code is 130 after SIGINT and 143 after SIGTERM.
- The strategy is never `retry`, since someone stopped the Run on purpose. It is `none` when nothing changed. When something may have, it is `reconcile`, or `retry_same_key` with [a key](#execution).
- The first cause counts. A second Ctrl+C, or a Timeout that runs out later, changes nothing.
- Do not listen for these signals yourself. A listener that calls `process.exit` costs the caller the Envelope.
- Once the Envelope is written out, the two signals end the process at once, as in any program. That matters when your code left something running.
- `--help`, `--schema`, `--context` and `--version` do not catch them, and no Run catches SIGHUP, SIGQUIT or SIGBREAK.

**On Windows only Ctrl+C reaches a program.** Whatever stops a process there in another way ends it at once, without an Envelope: `kill()` in Node, `taskkill /F`, an agent harness that gives up. Ctrl+Break and closing the window do so too. Nothing in the process can prevent it, so a caller that needs an answer passes `--timeout`.

## Behind a proxy

A CLI uses the proxy that its environment names, and you declare nothing for it. That covers the sign-in, every `fetch`, and what your code sends with Node's `http` and `https`. A client that brings an agent of its own, as some SDKs do, needs the proxy in its own options. A proxy also replaces the global agent of `http` and `https`, and the global dispatcher of `fetch`, that your code has set before `run(cli)`: set yours in the module of the [Dependencies](dependencies.md), which loads later.

| Variable      | What it holds                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------- |
| `HTTP_PROXY`  | The proxy for `http:` addresses, such as `http://proxy.example.com:8080`                           |
| `HTTPS_PROXY` | The proxy for `https:` addresses, in the same form                                                 |
| `NO_PROXY`    | Hosts that are reached without it, such as `git.example.com,.internal.example.com`, or `*` for all |

- The lower-case form of a name works too, and wins when both are set. `ALL_PROXY` is not read.
- **Requests to this machine do not go through the proxy**, without a word in `NO_PROXY`: those to `localhost` and the names under it, `127.0.0.1` and `[::1]`. Other ways to write a loopback address, such as `127.0.0.2`, are not covered for `fetch`.
- A variable that is empty or blank counts as not set.
- An address has to start with `http://` or `https://`. With any other, each command of your app fails before it starts. The message does not repeat the address, which can hold a password, and `--debug` prints `***` for that password. With `*` in `NO_PROXY` no address is looked at:

```text
$ HTTPS_PROXY=proxy.example.com:8080 shop order get order_7
{"ok":false,"error":{"code":"USER_ACTION_REQUIRED","message":"The address of the proxy in HTTPS_PROXY cannot be used. Ask the user to correct it (expected: such as http://proxy.example.com:8080), or to unset the variable","outcome":"not_started","recovery":{"strategy":"manual"}},"meta":{...}}
```

When there is no connection, the message of [the HTTP client](http.md) names the address or the host that did not answer, which is then the proxy. For an `https:` address the proxy opens a tunnel. When it refuses with a 4xx, such as a 403 or a 407, the message says that a proxy did not let the request through, with the status, and the strategy is `manual`. `ERR_PROXY_TUNNEL` in the message says that the proxy could not reach the host, such as for a 502. The commands of [the sign-in](signing-in.md) say the same about its server. For an `http:` address the proxy answers in the place of the service, so a 403 of the proxy reads as one of the service.

`--help` and the other flags that describe the CLI do not look at these variables. Neither does [`testCli`](testing.md): a test sends its requests as the test runner does.

## After a Run is stopped

The same happens after the time is up, after Ctrl+C or SIGTERM, after [an error that nobody handles](#an-error-that-nobody-handles), and when [stdout can no longer be written](#when-stdout-cannot-be-written) while a file or list is sent to it. Below, the **code of the cause** is `DEADLINE_EXCEEDED`, `CANCELLED` or `INTERNAL`, or for stdout `STDOUT_CLOSED` or `ARTIFACT_WRITE_FAILED`.

- **Your code has 500 ms to finish**, the disposal of the [Dependencies](dependencies.md) included. This is the **Grace period**.
- **Your code fails in that time:** the framework reports the code of the cause, whatever you returned or threw. You never have to find out why a request was aborted.
- **Your code succeeds in that time:** the caller gets the result, with exit code 0. Only an error that nobody handles or a lost stdout makes it a failure.
- **`plan` returns:** `run` is not called. A `--dry-run` still returns the plan.
- **A page of `--all` arrives:** `run` is not called for a further page, and the Run fails. When it was the last page, the caller gets the whole list.
- **A file is being written:** it may be finished in that time, and the Run is then a success. If it is not, [no file appears](files.md#when-a-run-is-stopped).
- **Bytes, a file on disk or a complete list go to stdout, with `--output -`:** they may be sent in that time, and the Run is then a success. If stdout is read too slowly, the Run fails, and stdout holds only a part.
- **A stream you returned is being sent to stdout, with `--output -`:** nothing more is sent. If something was left, the Run fails, and stdout holds only the part before that.
- **Your code does not finish:** the framework reports the code of the cause without waiting any longer. The `outcome` is that of the step the Run was in, as in [the table](#what-happens-in-a-run): `not_started` up to the factory, `not_applied` in `plan`, in `run` as [after a throw](#when-your-code-throws), and after `run` as in steps 10 and 11. It does not dispose the Dependencies, since your handler or a stream it returned may still use them.
- **Only the disposal does not finish:** the result stands, with a `DISPOSE_FAILED` warning.

When the framework stopped waiting for something, or an error reached nobody, it ends the process as soon as the Envelope is written out, so whatever your code was still doing stops there. In every other Run the process ends by itself, once nothing keeps it alive. One thing is always finished first: a request for tokens that the framework has sent to the server of [the sign-in](signing-in.md#how-long-a-sign-in-lasts), and the storing of the answer. It takes 10 seconds at most, and Ctrl+C has no effect meanwhile. The same holds for an approval that has reached [`self auth finish`](signing-in.md#wait-for-the-approval) through the browser, which can take 30 seconds to store while another command changes the sign-in.

The first cause counts. When `signal` is aborted in `await a; await b`, both promises can fail while only `a` is awaited. That error reaches nobody either, but the Run is already stopped, so it changes neither the code nor a success. `--debug` prints it if it comes before the Envelope.

A handler that blocks the event loop, with a long computation or a synchronous call such as `execFileSync`, delays all of this. The end of the time, Ctrl+C and SIGTERM are noticed only when the handler gives the event loop back. A handler that never does gets no Envelope, and Ctrl+C does not end it. Move such work to a child process or a worker, and wait for that with `signal`.

`signal` is there without `--timeout` too, so you never have to check for it. As long as nothing stops the Run, the framework waits for your code, and for the disposal, as long as they take.

## Execution

`execution` declares the most a command may do, whatever its input. The framework derives flags, advice and `--help` from it.

- `effect`: `read` changes nothing, `write` creates or changes something, `destructive` removes something that cannot be restored, or replaces a value that the caller could not have read before and put back. So a new title is a `write` when another command shows the current one, and a new password is `destructive` when nobody can read the old one, the first password included, since the effect is the worst case.
- `idempotency`, on a `write` or `destructive` command, says whether repeating the call is safe: `natural` when it always is, `keyed` when it is with the same key, `none` when the caller must look first.
- `confirm` says whether the call needs `--yes`. It is `true` for `destructive` and `false` for `write` unless you set it.

Make `confirm` a function of the input only when some inputs need `--yes` and others do not, such as `(input) => input.amount > 100`. `--help` then says "requires --yes for some inputs" and `--schema` says `conditional`, so a function that always returns `true` misleads the caller.

A `keyed` command takes `--idempotency-key <key>`. `plan` and `run` receive it as `idempotencyKey`, which is `undefined` when the caller gave none. A key is 1 to 255 visible ASCII characters; anything else fails with `INVALID_INPUT` before `plan`. The framework neither requires nor remembers keys: pass it to a service that does, such as with [`write`](http.md#a-request-that-changes-something).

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
