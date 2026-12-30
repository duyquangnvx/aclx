---
title: Send a request from a command
description: Read from an HTTP service or change something there, turn each refusal into an Error code, and let httpFail report the rest with the right outcome.
---

# Send a request from a command

`deps.service` is an HTTP client that [the CLI makes once](connect.md). A handler sends a request and gets the reply, checked and typed, or a failure as a value. The command reports the refusals it knows, and `httpFail` reports every other failure.

```ts
// src/commands/order/get.ts
import { defineCommand, fail } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";

import { orderIdSchema, orderSchema } from "../../order.js";

export const input = { id: orderIdSchema.describe("The order's ID") };

export default defineCommand({
  description: "Read one order",
  input,
  output: orderSchema,
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  errors: [...HTTP_ERRORS, "NOT_FOUND"],
  run: async ({ input: { id }, deps: { service } }) => {
    const order = await service.read({
      path: ["orders", id],
      reply: orderSchema,
      refusals: [404],
    });
    if (order.ok) return order.value;
    if (order.reason !== "refused") return httpFail(order);
    return fail("NOT_FOUND", { message: `No order has the ID ${id}` });
  },
});
```

```ts
// src/order.ts
import { z } from "zod";

export const orderIdSchema = z
  .string()
  .regex(/^order_\d+$/u, "Expected an ID that `shop order list` returned");

export const orderSchema = z.object({ id: z.string(), customer: z.string(), total: z.number() });
```

```text
$ shop order get order_7
{"ok":true,"data":{"id":"order_7","customer":"Ana","total":99},"meta":{...}}
```

`HTTP_ERRORS` holds the four codes that `httpFail` returns. A command that returns `httpFail` without them in its `errors` is a type error.

## A request

`read` is for a request that changes nothing, and `write` for a `POST`, `PUT`, `PATCH` or `DELETE` that does.

- **`path`** has one text for each segment, and each is encoded. An empty segment, `.` and `..` throw, so give an ID its form in the input schema.
- **`query`** takes texts and numbers, and leaves out what is `undefined`.
- **`reply`** is a zod schema for JSON, or a function of the bytes and the `Headers`: `() => null` for an empty reply, or one that reads a next page out of `headers.get("link")`.
- **`refusals`** lists [the refusals the command expects](#refusals).
- **`body`** is an object or an array, sent as JSON without what is `undefined`, or [a file, a form or bytes](files.md#upload-a-file).
- **`idempotencyKey`**, of a `write`, is the argument of a [`keyed`](commands.md#execution) command as it is. It is sent as `Idempotency-Key: "order-7"`, in double quotes as [the draft standard](https://www.ietf.org/archive/id/draft-ietf-httpapi-idempotency-key-header-09.txt) has it, and without a key no header is sent.
- **`token: false`** sends the request without the token.
- **`method: "POST"`** makes `read` send a `body`, for a service that searches that way.

## A request that changes something

This command has a key, and refusals that the service tells apart by name:

```ts
// src/commands/order/refund.ts
import { defineCommand, fail, next } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { orderIdSchema } from "../../order.js";

const TOO_MUCH = "https://shop.example.com/problems/too-much";
const KEY_IN_PROGRESS = "https://shop.example.com/problems/key-in-progress";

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
  errors: [...HTTP_ERRORS, "NOT_FOUND", "PERMISSION_DENIED", "CONFLICT"],
  run: async ({ input: { id, amount }, idempotencyKey, deps: { service } }) => {
    const refund = await service.write({
      method: "POST",
      path: ["orders", id, "refunds"],
      body: { amount },
      idempotencyKey,
      reply: z.object({ refundId: z.string() }),
      refusals: [403, 404, TOO_MUCH, KEY_IN_PROGRESS],
    });
    if (refund.ok) return refund.value;
    if (refund.reason !== "refused") {
      return httpFail(refund, { command: next("order get", { id }) });
    }
    switch (refund.refusal) {
      case 403:
        return fail("PERMISSION_DENIED", { message: refund.message });
      case 404:
        return fail("NOT_FOUND", { message: `No order has the ID ${id}` });
      case TOO_MUCH:
        return fail("CONFLICT", { message: refund.message, strategy: "correct_input" });
      case KEY_IN_PROGRESS:
        return fail("CONFLICT", {
          message: "The first call with this key is still being handled. Repeat it later",
          outcome: "unknown",
        });
    }
  },
});
```

When the connection closes before the reply, and the caller gave no key, stderr holds:

```text
{"ok":false,"error":{"code":"UNAVAILABLE","message":"The connection to the shop closed before its reply arrived (ECONNRESET), so the request may or may not have been carried out","outcome":"unknown","recovery":{"strategy":"reconcile","command":"shop order get order_7","argv":["shop","order","get","order_7"]},"details":{"cause":"network"}},"meta":{...}}
```

**Return `httpFail` for `reason !== "refused"` first.** TypeScript then knows that `refusal` is one of your list, and that the `switch` leaves none out. The options of `httpFail`:

- **`command`** is what finds out whether the change was made. It is left out when nothing was changed, and when the caller gave a key to repeat the call with, so you need no branch for it.
- **`message`** replaces the text of the failure. Start it with `refund.message` to add to that.
- **`partial`** and **`applied`** are for [a command that has changed something before](#several-requests-in-one-command).

## Refusals

A **refusal** is an answer by which the service declines the request and which your command expects. List it by its status or by its name. `message` is what the service says about it.

- **A status** is any 4xx but 401, 407, 408 and 429, which mean [the same for every request](#what-each-answer-means).
- **A name** is the `type` of a problem document ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html)). For errors of any other form, [the client reads the name](connect.md#errors-in-a-form-of-their-own).
- **A name wins over the status.** When the reply names its error and the name is not listed, it throws, though its status is listed. List the names when the service has them.
- **A body that is no JSON object throws too**, since a wrong URL often gives a page in HTML.

A refusal is `not_applied`. When it says that an earlier request with the same key is still being handled, return it with `outcome: "unknown"`, as above, since that one may make the change.

## What each answer means

The `outcome` is that of a `write`. After a `read` it is always `not_applied`.

| What happened                                       | `outcome`                   | Sent again         | `httpFail` returns           |
| --------------------------------------------------- | --------------------------- | ------------------ | ---------------------------- |
| No connection was made, or 408                      | `not_applied`               | Yes                | `UNAVAILABLE`                |
| The connection closed before the reply              | `unknown`                   | If repeatable      | `UNAVAILABLE`                |
| `timeoutMs` ran out, or the Run was stopped         | `unknown`, once it was sent | No                 | `UNAVAILABLE`                |
| 500 or more                                         | `unknown`                   | If repeatable      | `UNAVAILABLE`                |
| 429                                                 | `not_applied`               | Yes                | `RATE_LIMITED`               |
| 401, or there is no token                           | `not_applied`               | With a newer token | `AUTH_REQUIRED`              |
| A person has to put the sign-in right               | `not_applied`               | No                 | `USER_ACTION_REQUIRED`       |
| A proxy refused, or the certificate is bad          | `not_applied`               | No                 | `UNAVAILABLE` with `manual`  |
| A redirect, which is not followed                   | `unknown`                   | No                 | `UNAVAILABLE` with `manual`  |
| A refusal that the request lists                    | `not_applied`               | No                 | Nothing: the command decides |
| Any other 4xx, or a reply that does not fit `reply` | `unknown`                   | No                 | It throws: `INTERNAL`        |

- **Repeatable** is every `read`, `PUT` and `DELETE`, and a `write` with an `idempotencyKey`. Set `idempotent: true` or `false` on a request where your service differs.
- **Nothing was changed** after a redirect with 307 or 308, and after a server error that the client lists in [`notAppliedStatuses`](connect.md#the-client), which is always sent again. The `outcome` is then `not_applied`.
- **Sent again** means up to 3 times in all, within `timeoutMs`. The client waits a quarter of a second, then one second, or as long as `Retry-After` says, and 5 seconds at most in all. A newer token is tried once, without a wait. So write no loop of your own.
- **Once a try may have been carried out**, the `outcome` stays `unknown`, whatever a later try gets. A refusal is then `unavailable` and not `refused`, since a `DELETE` that was carried out gets a 404 when it is sent again. `httpFail` reports it, so it needs no branch. When its name says more, such as that the key was used for another request, test `refund.reason === "unavailable" && refund.refusal === KEY_REUSED` in the branch for `reason !== "refused"`, and keep the name in the `switch` as well.
- **Every server error is `UNAVAILABLE`**, also one that the service does not document. A command does not look for the status, and does not read it out of the `message`, whose wording can change.

## Several requests in one command

Once a request of your command has changed something, tell `httpFail` so for every later one, a `read` included. Otherwise the caller hears `not_applied` and makes the change a second time. Pass `partial` when a part of the change is missing, and `applied` when all of it was made and only something after it failed. The text names what was made.

```ts
// src/place-order.ts
import { fail, next } from "@aclx/core";
import { type HttpClient, httpFail } from "@aclx/core/http";

import { orderSchema } from "./order.js";

export async function placeOrder(service: HttpClient, customer: string, form: Blob) {
  const placed = await service.write({
    method: "POST",
    path: ["orders"],
    body: { customer },
    reply: orderSchema,
  });
  if (!placed.ok) return httpFail(placed, { command: next("order list", { customer }) });

  const { id } = placed.value;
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

- **List every refusal that the service documents** for a request after a change, and write the `outcome` yourself, as above. A 4xx that you left out ends in `INTERNAL`, which cannot name what was made. So does a file that cannot be read, so read files before the first request.
- **In a loop**, `partial: undefined` stands for nothing changed yet.
