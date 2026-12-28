---
title: Call an HTTP service
description: Send requests with the client of @aclx/core/http, read the reply with a schema, upload files, list the refusals a command expects, and turn every other failure into the right fail(), which says whether a write was made. A request is sent again when that is safe.
---

# Call an HTTP service

`@aclx/core/http` has an HTTP client for [the Dependencies](dependencies.md). A handler sends one request and gets the reply, checked and typed, or a failure as a value. `httpFail` turns that failure into the `fail()` of the command, with the same Error codes on every CLI built on aclx.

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

const productSchema = z.object({ id: z.string(), name: z.string(), unitPrice: z.number() });

export const input = {
  id: z
    .string()
    .regex(/^product_\d+$/u, "Expected an ID such as product_1")
    .describe("The product's ID"),
};

export default defineCommand({
  description: "Read one product",
  input,
  output: productSchema,
  execution: { effect: "read" },
  cli: { positional: ["id"] },
  errors: [...HTTP_ERRORS, "NOT_FOUND"],
  run: async ({ input: { id }, deps: { service } }) => {
    const product = await service.read({
      path: ["products", id],
      reply: productSchema,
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

`HTTP_ERRORS` holds the four codes that `httpFail` returns: `AUTH_REQUIRED`, `USER_ACTION_REQUIRED`, `UNAVAILABLE` and `RATE_LIMITED`. A command that returns `httpFail` without them in its `errors` is a type error.

The client reads a reply whole, follows no redirect, and [sends a request again](#when-a-request-is-sent-again) after a short outage when that is safe, and with a newer token when the service refuses the first one. `read` is for a request that changes nothing, and [`write`](#a-request-that-changes-something) for one that does.

## The client

- **`service`** is the service's name in the messages, as it reads inside a sentence: `the shop`, `GitHub`.
- **`url`** is the http or https address that every path is added to, so it may have a path of its own, such as `https://example.com/api`. Another protocol, credentials, a query or a fragment throw, and the Run ends in `INTERNAL`. Check the protocol in [the Setting](settings.md), so that a wrong one is `USER_ACTION_REQUIRED`. A `.refine()` there can check the rest.
- **`token`** is optional. It is called for each request, and what it gives is sent as `Authorization: Bearer`. Pass [the `token` of the factory](signing-in.md#use-the-token) itself and not a function around it, since the client calls it again with [the token that the service refused](#after-a-401). A function of your own that gets the token elsewhere has to end when `signal` is aborted, or a stopped `write` is `unknown`. It must not put the token into the message of an error, because `--debug` prints it.
- **`headers`** go with every request. An API key goes here, and so does a `User-Agent`, which some services insist on and the client does not send by itself.
- **`timeoutMs`** is how long one request may take, from opening its connection to the last byte of its reply, in whole milliseconds from 1. When it is sent again, all tries and the waits between them count. An upload counts too, so leave room for the largest file. The time that `token` takes does not count.
- **`signal`** is that of the factory. It ends the request when [the Run is stopped](runs.md#after-a-run-is-stopped).
- **`readError`** is for a service whose [errors have a form of their own](#errors-of-another-form).
- **`notAppliedStatuses`** lists the server errors, such as `[503]`, after which the service promises that it [changed nothing](#failures). Leave it out when its documentation says nothing of the kind.

## A request

- **`path`** has one text for each segment, and each is encoded: `["products", "a/b"]` is `/products/a%2Fb`. An empty segment, `.` and `..` throw before anything is sent, because they would lead to another address. Give an ID its form in the input schema, as above. A bad one is then `INVALID_INPUT`, which the caller can correct, and not `INTERNAL`.
- **`query`** takes texts and numbers, and leaves out what is `undefined`. Pass an optional `cursor` as it is.
- **`token: false`** sends the request without the token. Use it in a command with [`auth: false`](signing-in.md).
- **`reply`** is a zod schema for JSON, or a function of the bytes and the headers for everything else. A reply that does not fit the schema, or a function that throws, [ends in `INTERNAL`](#failures).
- **`refusals`** lists [the refusals the command expects](#refusals).
- **`idempotent`** says whether [the request may be sent again](#when-a-request-is-sent-again) though the service may have carried it out, where the usual answer is wrong.
- **`method: "POST"`** makes `read` send a `body`, for a service that searches that way. It stays a request that changes nothing.

The function gets a [`Headers`](https://developer.mozilla.org/en-US/docs/Web/API/Headers) object, for a service that names the next page there:

```ts
// src/products.ts
import type { HttpClient, HttpResult } from "@aclx/core/http";
import { z } from "zod";

const namesSchema = z.array(z.string());

export interface NamePage {
  readonly names: readonly string[];
  readonly link: string | null;
}

export async function productNames(
  service: HttpClient,
  cursor: string | undefined,
): Promise<HttpResult<NamePage>> {
  return service.read({
    path: ["products", "names"],
    query: { cursor, limit: 100 },
    reply: (body, headers) => ({
      names: namesSchema.parse(JSON.parse(new TextDecoder().decode(body))),
      link: headers.get("link"),
    }),
  });
}
```

`HttpResult<T, 403 | 404>` is the type of a result whose request lists these refusals, and `HttpFailure<403 | 404>` that of its failures. For a `write` they are `HttpResult<T, 403 | 404, "unknown">` and `HttpFailure<403 | 404, "unknown">`. A helper for both takes `HttpFailure<403 | 404, O>`, where `O` extends `RequestOutcome`.

## A request that changes something

`write` takes what `read` does, and its `method` is `POST`, `PUT`, `PATCH` or `DELETE`. When it fails, the `outcome` says whether the change was made, so pass `httpFail` the command that finds out:

```ts
// src/commands/order/create.ts
import { defineCommand, fail, next } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { orderSchema } from "../../shop.js";

export const input = {
  customer: z.string().min(1).describe("Who orders"),
  product: z
    .string()
    .regex(/^product_\d+$/u, "Expected an ID such as product_1")
    .describe("The product's ID"),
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
    if (created.reason === "refused") {
      return fail("CONFLICT", { message: created.message });
    }
    return httpFail(created, { command: next("order list", { customer }) });
  },
});
```

When the connection closes before the reply, stderr holds:

```text
{"ok":false,"error":{"code":"UNAVAILABLE","message":"The connection to the shop closed before its reply arrived (ECONNRESET), so the request may or may not have been carried out","outcome":"unknown","recovery":{"strategy":"reconcile","command":"shop order list --customer Ana","argv":["shop","order","list","--customer","Ana"]},"details":{"cause":"network"}},"meta":{...}}
```

- **`body`** is an object or an array, sent as JSON without what is `undefined`, or [bytes, a file or a form](#a-body-that-is-no-json). For a service that wants another media type than `application/json`, such as `application/vnd.api+json`, name it as `content-type` in the `headers` of the client.
- **`idempotencyKey`** is sent as `Idempotency-Key`, in double quotes, as [the draft of that header](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/) has it. Pass [the `idempotencyKey` of a `keyed` command](runs.md#execution) as it is: without a key no header is sent.
- **`reply`** is needed here too. For an empty one, such as after a `DELETE`, pass `() => null`.

`httpFail` takes these options:

- **`command`** is the check to suggest. It is left out when the `outcome` is `not_applied`, and when the caller gave [an Idempotency key](failures.md#recovery) to repeat the call with, so you need no branch for it.
- **`applied`** or **`partial`** says what [an earlier request](#after-a-change) of the command has changed.
- **`message`** takes the place of the client's, for a command that knows more and has changed nothing before. Put `created.message` into it, which says what went wrong.

In a command with the effect `read`, a failure of `write` is a type error.

### After a change

Once a request of your command has changed something, tell `httpFail` so for every later one, a `read` included. Otherwise a failure after the change can say `not_applied`, and the caller makes the change a second time.

- **`applied`** when the whole change was made, and only something after it failed.
- **`partial`** when a part of the change was made.

```ts
// src/place-order.ts
import { next } from "@aclx/core";
import { type HttpClient, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { orderIdSchema, orderSchema } from "./shop.js";

export async function placeOrder(service: HttpClient, customer: string) {
  const placed = await service.write({
    method: "POST",
    path: ["orders"],
    body: { customer },
    reply: z.object({ id: orderIdSchema }),
  });
  if (!placed.ok) return httpFail(placed, { command: next("order list", { customer }) });
  const { id } = placed.value;

  const order = await service.read({ path: ["orders", id], reply: orderSchema });
  if (order.ok) return order.value;
  return httpFail(order, {
    applied: `Placed the order ${id}.`,
    command: next("order get", { id }),
  });
}
```

The text names what was made, with its ID, and the message of the failure follows it. The `command` always stays. When the connection closes during the second request, stderr holds:

```text
{"ok":false,"error":{"code":"UNAVAILABLE","message":"Placed the order order_7. The connection to the shop closed before its reply arrived (ECONNRESET). The request was tried 3 times","outcome":"applied","recovery":{"strategy":"reconcile","command":"shop order get order_7","argv":["shop","order","get","order_7"]},"details":{"cause":"network"}},"meta":{...}}
```

With several changes, `partial` also says what is left to do:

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

- **List every refusal that the service documents** for a request after a change. One that is not listed [ends in `INTERNAL`](#failures), which cannot name what was made.
- **Write the `outcome` of such a refusal yourself**, as above. The one of the failure is about that request alone, so it is `not_applied`.
- **Call a step done only when its request was `ok`.** The message of the failure says whether the last one may have been carried out.
- **Read the files before the first request** when they fit in memory. When one cannot be read later, the Run ends in `INTERNAL` too.
- **In a loop**, `undefined` stands for nothing changed yet: `partial: made.length === 0 ? undefined : "Placed the orders " + made.join(", ") + "."`.

### A body that is no JSON

| `body`         | Sent as                                                                    |
| -------------- | -------------------------------------------------------------------------- |
| A `Uint8Array` | Its bytes, with the `content-type` of the client's `headers`, or with none |
| A `Blob`       | Its bytes, with its `type` as the media type                               |
| A `FormData`   | `multipart/form-data`, with the files that it holds                        |

A Blob of a file is read while it is sent, so its size does not matter to the memory. Node makes one with [`openAsBlob`](https://nodejs.org/api/fs.html#fsopenasblobpath-options) from the `path` of a [`t.file()`](files.md#take-a-file) input:

```ts
// src/commands/product/manual.ts
import { openAsBlob } from "node:fs";

import { defineCommand, fail, t } from "@aclx/core";
import { HTTP_ERRORS, httpFail } from "@aclx/core/http";
import { z } from "zod";

export const input = {
  id: z
    .string()
    .regex(/^product_\d+$/u, "Expected an ID such as product_1")
    .describe("The product's ID"),
  manual: t.file({ mimeType: "application/pdf" }).describe("The manual, a PDF file"),
};

export default defineCommand({
  description: "Replace the manual of a product",
  input,
  output: z.object({ pages: z.int() }),
  execution: { effect: "write", idempotency: "natural" },
  errors: [...HTTP_ERRORS, "NOT_FOUND"],
  run: async ({ input: { id, manual }, deps: { service } }) => {
    const type = manual.mimeType;
    const file =
      manual.path === null
        ? new Blob([await manual.bytes()], { type })
        : await openAsBlob(manual.path, { type });
    const form = new FormData();
    form.set("language", "en");
    form.set("manual", file, "manual.pdf");
    const replaced = await service.write({
      method: "PUT",
      path: ["products", id, "manual"],
      body: form,
      reply: z.object({ pages: z.int() }),
      refusals: [404, 413],
    });
    if (replaced.ok) return replaced.value;
    if (replaced.reason !== "refused") return httpFail(replaced);
    const { refusal, message } = replaced;
    return refusal === 404
      ? fail("NOT_FOUND", { message })
      : fail("INVALID_INPUT", { issues: [{ path: ["manual"], message }] });
  },
});
```

`path` is `null` for stdin, whose bytes are in memory anyway. A text in another format, such as `application/x-www-form-urlencoded`, goes as a Blob too: `new Blob([text], { type })`. A stream is a type error, since its length is not known.

- **A form is written as a browser writes it.** A line break in a text field becomes CRLF, so put a text that must stay as it is in a Blob.
- **A file that changes, or that cannot be read to its end, ends the Run in `INTERNAL`.** The service never gets the end of that request.
- **A service may answer before it has the whole body**, as with a 413 for a file that is too large. The client then sends no more, and the answer counts like any other. After a success it sends the rest, and when that is cut off by the time limit, the write is `unknown`.

## Failures

A failure has `ok: false`, a `reason`, a `message` and an `outcome`. After `read` the `outcome` is always `not_applied`. After `write` it says whether the change was made:

| What happened                                                                                  | `outcome`                                       | Sent again                                      | `reason`        | What `httpFail` returns                                           |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------- | --------------- | ----------------------------------------------------------------- |
| No connection was made                                                                         | `not_applied`                                   | Yes                                             | `unavailable`   | `UNAVAILABLE`, `network`                                          |
| The connection closed while or after the request was sent, or during a good reply or a refusal | `unknown`                                       | If idempotent                                   | `unavailable`   | `UNAVAILABLE`, `network`                                          |
| The time limit ran out or the Run was stopped, before there was a connection                   | `not_applied`                                   | No                                              | `unavailable`   | `UNAVAILABLE`, `timeout`                                          |
| The time limit ran out or the Run was stopped, after that                                      | `unknown`                                       | No                                              | `unavailable`   | `UNAVAILABLE`, `timeout`                                          |
| A status of 500 or more, 503 included                                                          | `unknown`, unless `notAppliedStatuses` lists it | If idempotent, or `notAppliedStatuses` lists it | `unavailable`   | `UNAVAILABLE`, `upstream`                                         |
| 408: the service did not get the whole request                                                 | `not_applied`                                   | Yes                                             | `unavailable`   | `UNAVAILABLE`, `upstream`                                         |
| The connection could not be made secure, such as for a bad certificate                         | `not_applied`                                   | No                                              | `misconfigured` | `UNAVAILABLE`, `network`, `manual`                                |
| A proxy refused: 407, or any 4xx for a tunnel                                                  | `not_applied`                                   | No                                              | `misconfigured` | `UNAVAILABLE`, `network`, `manual`                                |
| 307 or 308, which ask to send the same request elsewhere                                       | `not_applied`                                   | No                                              | `misconfigured` | `UNAVAILABLE`, `upstream`, `manual`                               |
| Another redirect, which can lead to the result of a request that was carried out               | `unknown`                                       | No                                              | `misconfigured` | `UNAVAILABLE`, `upstream`, `manual`                               |
| 429                                                                                            | `not_applied`                                   | Yes                                             | `rate-limited`  | `RATE_LIMITED`; `retryAfterMs` is `null` without a usable time    |
| 401                                                                                            | `not_applied`                                   | [Once](#after-a-401), with a newer token        | `unauthorized`  | `AUTH_REQUIRED`                                                   |
| There is no token to send, as without a sign-in                                                | `not_applied`                                   | No                                              | `unauthorized`  | `AUTH_REQUIRED`                                                   |
| There is none until a person has changed something, such as a file that cannot be written      | `not_applied`                                   | No                                              | `needs-person`  | `USER_ACTION_REQUIRED`                                            |
| A refusal that the request lists                                                               | `not_applied`                                   | No                                              | `refused`       | Nothing: it is a type error to pass it on, so the command decides |
| A reply that cannot be read, or a refusal that the request does not list                       | `unknown`                                       | No                                              | It throws       | The Run ends in `INTERNAL`                                        |

`UNAVAILABLE` has a `cause`, and the strategy `manual` where a repeat fails in the same way.

So `not_applied` is certain, and where the client cannot tell, it is `unknown`. List a status in `notAppliedStatuses` only when the service documents it. A gateway in front of the service sends the same statuses, also after the service did its work.

On a CLI with `auth` the framework [adds to `AUTH_REQUIRED` how to sign in again](signing-in.md#when-the-service-refuses-the-token), so your command says nothing about it. After `--timeout` or Ctrl+C it [puts its own code](failures.md#a-write-that-was-cut-off) in the place of `UNAVAILABLE` or `RATE_LIMITED`, and keeps the message, the `outcome` and the `command`.

The message about a redirect names the new address, without its query. One about a connection can name [the proxy](runs.md#behind-a-proxy) instead of the service. After `INTERNAL`, `--debug` prints what was thrown.

### When a request is sent again

A request that fails for a moment is sent up to 3 times: again after a quarter of a second and then after one second, or when `Retry-After` says. All waits together take 5 seconds at most and count towards `timeoutMs`. A success says nothing about it, and a failure says in its message how often the request was tried, unless it is a [refusal](#refusals). When the next wait or try does not fit into the time, the failure is returned at once.

A request is **idempotent** when a second one changes nothing more. That is every `read`, `PUT` and `DELETE`, and a `write` with an `idempotencyKey`. Where your service differs, say so on the request:

- **`idempotent: true`** for a `PATCH` or a `POST` that its documentation calls safe to repeat, such as one that sets fields to fixed values.
- **`idempotent: false`** for a `PUT` or a `DELETE` that does more on each call, and for a `read` that takes something away, such as the next item of a queue.

**A refusal after a lost reply or a server error can be the effect of your own request**: a `DELETE` whose reply was lost gets a 404 the next time. The failure of the `write` is then not `refused` but `unavailable`, with the `outcome` `unknown`, and `httpFail` reports it. The answer is in its `refusal`, which holds any status or name, also one that the request does not list. It is for a command that knows more, such as one that has just read what it deletes.

### After a 401

The client asks `token` for a newer token, which [renews the sign-in](signing-in.md#when-the-service-refuses-the-token) where that is possible, and sends the request once more without a wait. It does so for a `write` too, since a 401 changed nothing. This is not one of the 3 times above.

When no newer token helps, `httpFail` returns `AUTH_REQUIRED`, `UNAVAILABLE` when the server that renews the sign-in did not answer, or `USER_ACTION_REQUIRED` when [the sign-in cannot be stored](signing-in.md#how-long-a-sign-in-lasts). When too little of `timeoutMs` is left for the second try, it is `UNAVAILABLE` too, and the caller's next call uses the newer token. The `outcome` is `not_applied`, unless an earlier try may have been carried out. An error of a `token` of your own is thrown.

## Refusals

A **refusal** is an answer by which the service declines the request and which your command expects. List it in `refusals` by its status or by its name, and the failure has it as `refusal`, typed by your list. It says that this request changed nothing. Choose the Error code from it, as `product get` does. `message` is what the service says about it.

A refusal can be about an earlier request, such as one that says that the first request with this Idempotency key is still being processed. Only your command knows that, so return `outcome: "unknown"` for it.

A status is any 4xx but 401, 407, 408 and 429, which mean [the same for every request](#failures). The name is what the service calls its error. By default that is the `type` of a problem document ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html)), and the message is its `detail`. An address such as `https://example.com/errors/out-of-stock` then stands in the list as it is.

- **A name wins over the status.** When the reply names its error and the name is not listed, it throws, though its status is listed. A name says which kind of 409 it is, and your command was not written for this one. Some frameworks name every error, such as ASP.NET Core with a `type` for each status. List those names, or give the client a `readError` that returns no name for them.
- **The body has to be a JSON object**, also when you list the status. A page in HTML or an empty body is what a wrong URL gives, so it throws. For a service that refuses with an empty body, pass `readError: () => ({})`.

### Errors of another form

`readError` gets the bytes and the headers of a refusal, and returns its `name` and its `message`, each of them optional. Without a name the status counts. When the body has another form than you expect, let it throw.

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

## Test it

Start a server in the test and give its address to [`testCli`](testing.md) as the Setting, such as `env: { SHOP_URL: "http://127.0.0.1:8080", SHOP_TOKEN: "test-token" }`. The command then runs with the real client, and a failure is a reply of your server. With `Retry-After: 0` in a reply such as a 503, the client sends the request again without a wait.
