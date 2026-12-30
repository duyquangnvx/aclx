---
title: Call an HTTP service
description: Send requests with the client of @aclx/core/http, read the reply with a schema, list the refusals a command expects, and turn every other failure into the right fail(), which says whether a write was made.
---

# Call an HTTP service

`@aclx/core/http` has an HTTP client for [the Dependencies](dependencies.md). A handler sends one request and gets the reply, checked and typed, or a failure as a value. `httpFail` turns that failure into the `fail()` of the command.

```ts
// src/service.ts
import type { SignedInView } from "@aclx/core";
import { createHttpClient, type HttpClient } from "@aclx/core/http";

import type { settings } from "./settings.js";

export function createService({
  settings: { url, timeoutMs },
  token,
  signal,
}: SignedInView<typeof settings>): HttpClient {
  return createHttpClient({ service: "the shop", url, token, timeoutMs, signal });
}
```

```ts
// src/commands/product/get.ts
import { defineCommand, fail } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { productIdSchema } from "../../shop.js";

export const input = { id: productIdSchema.describe("The product's ID") };

export default defineCommand({
  description: "Read one product",
  input,
  output: z.object({ id: z.string(), name: z.string(), unitPrice: z.number() }),
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  errors: [...HTTP_ERRORS, "NOT_FOUND"],
  run: async ({ input: { id }, deps: { service } }) => {
    const product = await service.read({
      path: ["products", id],
      reply: z.object({ id: z.string(), name: z.string(), unitPrice: z.number() }),
      refusals: [404],
    });
    if (product.ok) return product.value;
    if (product.reason === "refused") return fail("NOT_FOUND", { message: product.message });
    return httpFail(product);
  },
});
```

When the shop cannot be reached, stderr holds:

```text
{"ok":false,"error":{"code":"UNAVAILABLE","message":"Cannot connect to the shop at https://shop.example.com (ECONNREFUSED at 192.0.2.7:443). The request was tried 3 times","outcome":"not_applied","recovery":{"strategy":"retry"},"details":{"cause":"network"}},"meta":{...}}
```

`HTTP_ERRORS` holds the four codes that `httpFail` returns. A command that returns `httpFail` without them in its `errors` is a type error.

## The client

- **`service`** is the service's name as it reads inside a sentence: `the shop`, `GitHub`.
- **`url`** is the http or https address that every path is added to, and may have a path of its own. Credentials, a query or a fragment throw.
- **`token`** is sent as `Authorization: Bearer`. Pass [the `token` of the factory](signing-in.md#use-the-token) itself and not a function around it, since the client calls it again after a 401.
- **`headers`** go with every request, such as an API key or a `User-Agent`. A `content-type` here replaces the `application/json` of a JSON body.
- **`timeoutMs`** is how long one request may take in all, with its reply, an upload and every time it is sent again.
- **`signal`** is that of the factory. It ends the request when [the Run is stopped](runs.md#stop-a-run-with---timeout-or-ctrlc).
- **`readError`** is for a service whose [errors have a form of their own](#refusals).
- **`notAppliedStatuses`** lists server errors, such as `[503]`, after which the documentation of the service promises that it changed nothing.

## A request

`read` is for a request that changes nothing, and `write` for a `POST`, `PUT`, `PATCH` or `DELETE` that does.

- **`path`** has one text for each segment, and each is encoded. An empty segment, `.` and `..` throw, so give an ID its form in the input schema.
- **`query`** takes texts and numbers, and leaves out what is `undefined`.
- **`reply`** is a zod schema for JSON, or a function of the bytes and the `Headers`: `() => null` for an empty reply, or one that reads a next page out of `headers.get("link")`.
- **`refusals`** lists [the refusals the command expects](#refusals).
- **`body`** is an object or an array, sent as JSON without what is `undefined`, or [a file, a form or bytes](files.md#upload-a-file).
- **`idempotencyKey`**, of a `write`, is sent as `Idempotency-Key: "order-7"`, in double quotes as [the draft standard](https://www.ietf.org/archive/id/draft-ietf-httpapi-idempotency-key-header-09.txt) has it. Pass [that of a `keyed` command](commands.md#execution) as it is: without a key no header is sent.
- **`token: false`** sends the request without the token.
- **`method: "POST"`** makes `read` send a `body`, for a service that searches that way.

## A request that changes something

When a `write` fails, the `outcome` says whether the change was made. Pass `httpFail` the command that finds out:

```ts
// src/commands/order/create.ts
import { defineCommand, fail, next } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { orderSchema, productIdSchema } from "../../shop.js";

export const input = {
  customer: z.string().min(1).describe("Who orders"),
  product: productIdSchema.describe("The product's ID"),
  quantity: z.number().int().min(1).default(1).describe("How many"),
};

export default defineCommand({
  description: "Place an order for a customer",
  input,
  output: orderSchema,
  execution: { effect: "write", idempotency: "none" },
  errors: [...HTTP_ERRORS, "CONFLICT"],
  run: async ({ input: { customer, product, quantity }, deps: { service } }) => {
    const created = await service.write({
      method: "POST",
      path: ["orders"],
      body: { customer, product, quantity },
      reply: orderSchema,
      refusals: [409],
    });
    if (created.ok) return created.value;
    if (created.reason === "refused") return fail("CONFLICT", { message: created.message });
    return httpFail(created, { command: next("order list", { customer }) });
  },
});
```

When the connection closes before the reply, stderr holds:

```text
{"ok":false,"error":{"code":"UNAVAILABLE","message":"The connection to the shop closed before its reply arrived (ECONNRESET), so the request may or may not have been carried out","outcome":"unknown","recovery":{"strategy":"reconcile","command":"shop order list --customer Ana","argv":["shop","order","list","--customer","Ana"]},"details":{"cause":"network"}},"meta":{...}}
```

The `command` is left out when nothing was changed, and when the caller gave an Idempotency key to repeat the call with, so you need no branch for it.

### Several requests in one command

Once a request of your command has changed something, tell `httpFail` so for every later one, a `read` included. Otherwise the caller hears `not_applied` and makes the change a second time. Pass `partial` when a part of the change is missing, and `applied` when all of it was made and only something after it failed. The text names what was made.

```ts
// src/place-order.ts
import { fail, next } from "@aclx/core";
import { type HttpClient, httpFail } from "@aclx/core/http";

import { orderSchema } from "./shop.js";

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

- **List every refusal that the service documents** for a request after a change, and write the `outcome` yourself, as above. One that is not listed ends in `INTERNAL`, which cannot name what was made. So does a file that cannot be read, so read files before the first request.
- **In a loop**, `partial: undefined` stands for nothing changed yet.

## Failures

A failure has `ok: false`, a `reason`, a `message` and an `outcome`. After `read` the `outcome` is always `not_applied`. After `write` it is:

| What happened                                                                  | `outcome`                                   | `httpFail` returns                       |
| ------------------------------------------------------------------------------ | ------------------------------------------- | ---------------------------------------- |
| No connection was made, or the service did not get the whole request (408)     | `not_applied`                               | `UNAVAILABLE`                            |
| The reply was lost, or the time ran out or the Run was stopped before it       | `unknown`                                   | `UNAVAILABLE`                            |
| A status of 500 or more that `notAppliedStatuses` does not list                | `unknown`                                   | `UNAVAILABLE`                            |
| 429                                                                            | `not_applied`                               | `RATE_LIMITED`                           |
| 401, or there is no token to send                                              | `not_applied`                               | `AUTH_REQUIRED`                          |
| The sign-in cannot be used until a person has changed something                | `not_applied`                               | `USER_ACTION_REQUIRED`                   |
| A proxy refused, or the certificate is bad                                     | `not_applied`                               | `UNAVAILABLE` with `manual`              |
| A redirect, which the client does not follow                                   | `unknown`, or `not_applied` for 307 and 308 | `UNAVAILABLE` with `manual`              |
| A refusal that the request lists                                               | `not_applied`                               | Nothing: the command decides             |
| A reply that does not fit `reply`, or a refusal that the request does not list | `unknown`                                   | It throws, so the Run ends in `INTERNAL` |

**Every server error is `UNAVAILABLE`**, also one that the service does not document. A command does not look for the status, and does not read it out of the `message`, whose wording can change.

The client sends a request up to 3 times after a short outage or a 429, within `timeoutMs`, when a second one cannot make the change twice. That is every `read`, `PUT` and `DELETE`, a `write` with an `idempotencyKey`, and any request that certainly changed nothing. Set `idempotent: true` or `false` on a request where your service differs. After a 401 it asks `token` for a newer one and sends the request once more. It waits a quarter of a second, then one second, or as long as `Retry-After` says, and 5 seconds at most in all. The message of a failure says how often it was tried. So write no loop of your own.

A refusal that answers a second try, after the reply to the first was lost, does not say what the first one did: a `DELETE` that was carried out gets a 404. The failure is then not `refused` but `unavailable`, with the `outcome` `unknown` and what the service answered in `refusal`, and `httpFail` reports it.

## Refusals

A **refusal** is an answer by which the service declines the request and which your command expects. List it by its status or by its name, and the failure has it as `refusal`, typed by your list. Choose the Error code from it. `message` is what the service says about it.

A refusal is `not_applied`. When it says that an earlier request with the same Idempotency key is still being handled, return it with `outcome: "unknown"`, since that one may make the change.

A status is any 4xx but 401, 407, 408 and 429, which mean [the same for every request](#failures). The name is the `type` of a problem document ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html)).

**A name wins over the status.** When the reply names its error and the name is not listed, it throws, though its status is listed. List the names when the service has them. A body that is no JSON object throws too, since a wrong URL often gives a page in HTML.

For errors of any other form, give the client a `readError`. It gets the bytes and the headers, and returns a `name` and a `message`, each of them optional. A request then lists `refusals: ["out_of_stock"]`. For a service that refuses with an empty body, pass `readError: () => ({})`.

```ts
// src/errors.ts
import { z } from "zod";

const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export function readError(body: Uint8Array): { readonly name: string; readonly message: string } {
  const { error } = errorSchema.parse(JSON.parse(new TextDecoder().decode(body)));
  return { name: error.code, message: error.message };
}
```

To test a command with the real client, see [testing.md](testing.md#test-against-a-server).
