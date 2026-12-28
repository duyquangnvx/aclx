---
title: Call an HTTP service
description: Send requests with the client of @aclx/core/http, read the reply with a schema, list the refusals a command expects, and turn every other failure into the right fail(), which says whether a write was made.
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
{"ok":false,"error":{"code":"UNAVAILABLE","message":"Cannot connect to the shop at https://shop.example.com (ECONNREFUSED at 192.0.2.7:443)","outcome":"not_applied","recovery":{"strategy":"retry"},"details":{"cause":"network"}},"meta":{...}}
```

`HTTP_ERRORS` holds the three codes that `httpFail` returns: `AUTH_REQUIRED`, `UNAVAILABLE` and `RATE_LIMITED`. A command that returns `httpFail` without them in its `errors` is a type error.

The client sends each request once, reads the reply whole and follows no redirect. `read` is for a request that changes nothing, and [`write`](#a-request-that-changes-something) for one that does.

## The client

- **`service`** is the service's name in the messages, as it reads inside a sentence: `the shop`, `GitHub`.
- **`url`** is the http or https address that every path is added to, so it may have a path of its own, such as `https://example.com/api`. Another protocol, credentials, a query or a fragment throw, and the Run ends in `INTERNAL`. Check the protocol in [the Setting](settings.md), so that a wrong one is `USER_ACTION_REQUIRED`. A `.refine()` there can check the rest.
- **`token`** is optional. It is called for each request, and what it gives is sent as `Authorization: Bearer`. Pass [the `token` of the factory](signing-in.md#use-the-token).
- **`headers`** go with every request. An API key goes here, and so does a `User-Agent`, which some services insist on and the client does not send by itself.
- **`timeoutMs`** is how long one request may take, from opening its connection to the last byte of its reply, in whole milliseconds from 1. The time that `token` takes does not count.
- **`signal`** is that of the factory. It ends the request when [the Run is stopped](runs.md#after-a-run-is-stopped).
- **`readError`** is for a service whose [errors have a form of their own](#errors-of-another-form).
- **`notAppliedStatuses`** lists the server errors, such as `[503]`, after which the service promises that it [changed nothing](#what-a-failure-says-about-the-change). Leave it out when its documentation says nothing of the kind.

## A request

- **`path`** has one text for each segment, and each is encoded: `["products", "a/b"]` is `/products/a%2Fb`. An empty segment, `.` and `..` throw before anything is sent, because they would lead to another address. Give an ID its form in the input schema, as above. A bad one is then `INVALID_INPUT`, which the caller can correct, and not `INTERNAL`.
- **`query`** takes texts and numbers, and leaves out what is `undefined`. Pass an optional `cursor` as it is.
- **`token: false`** sends the request without the token. Use it in a command with [`auth: false`](signing-in.md).
- **`reply`** is a zod schema for JSON, or a function of the bytes and the headers for everything else. A reply that does not fit the schema, or a function that throws, ends the Run in `INTERNAL`.
- **`refusals`** lists [the refusals the command expects](#refusals).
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

`HttpResult<T, 403 | 404>` is the type of a result whose request lists these refusals, and `HttpFailure<403 | 404>` that of its failures. For a `write` they are `HttpResult<T, 403 | 404, "unknown">` and `HttpFailure<403 | 404, "unknown">`.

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
      const { message, outcome } = created;
      return fail("CONFLICT", { message, outcome });
    }
    return httpFail(created, { command: next("order list", { customer }) });
  },
});
```

When the connection closes before the reply, stderr holds:

```text
{"ok":false,"error":{"code":"UNAVAILABLE","message":"The connection to the shop closed before its reply arrived (ECONNRESET), so the request may or may not have been carried out","outcome":"unknown","recovery":{"strategy":"reconcile","command":"shop order list --customer Ana","argv":["shop","order","list","--customer","Ana"]},"details":{"cause":"network"}},"meta":{...}}
```

- **`body`** is an object or an array, sent as JSON without what is `undefined`. For a service that wants another media type, such as `application/vnd.api+json`, name it as `content-type` in the `headers` of the client.
- **`idempotencyKey`** is sent as `Idempotency-Key`, in double quotes, as [the draft of that header](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/) has it. Pass [the `idempotencyKey` of a `keyed` command](runs.md#execution) as it is: without a key no header is sent.
- **`reply`** is needed here too. For an empty one, such as after a `DELETE`, pass `() => null`.

`httpFail` takes two options. `command` is the check to suggest. It is left out when the `outcome` is `not_applied`, so you need no branch for it. `message` takes the place of the client's, for a command that knows more. Put `created.message` into it, which says what went wrong.

In a command with the effect `read`, a failure of `write` is a type error.

### What a failure says about the change

After `read` the `outcome` is always `not_applied`. After `write`:

| What happened                                                                                 | `outcome`     |
| --------------------------------------------------------------------------------------------- | ------------- |
| No connection was made, or it could not be made secure                                        | `not_applied` |
| A proxy refused                                                                               | `not_applied` |
| 401, 408, 429, and every refusal that the request lists                                       | `not_applied` |
| 307 or 308, which ask to send the same request elsewhere                                      | `not_applied` |
| Another redirect, which can lead to the result of a request that was carried out              | `unknown`     |
| A status of 500 or more, 503 included, unless `notAppliedStatuses` lists it                   | `unknown`     |
| The connection closed or broke after the request was sent, also in the middle of a good reply | `unknown`     |
| The time limit ran out or the Run was stopped, before there was a connection                  | `not_applied` |
| The time limit ran out or the Run was stopped, after that                                     | `unknown`     |
| A reply that cannot be read, or a refusal that the request does not list: it is `INTERNAL`    | `unknown`     |

So `not_applied` is certain, and where the client cannot tell, it is `unknown`. A refusal can be about an earlier request, such as one that says that the first request with this Idempotency key is still being processed. Only your command knows that, so return `outcome: "unknown"` for it.

List a status in `notAppliedStatuses` only when the service documents it. A gateway in front of the service sends the same statuses, also after the service did its work.

## Failures

A failure has `ok: false`, a `reason`, a `message` and [an `outcome`](#what-a-failure-says-about-the-change).

| What happened                                                       | `reason`        | What `httpFail` returns                                                        |
| ------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------ |
| No connection, or it closed before the whole reply                  | `unavailable`   | `UNAVAILABLE` with the cause `network`                                         |
| 408: the service did not get the whole request                      | `unavailable`   | `UNAVAILABLE` with the cause `upstream`                                        |
| No reply within `timeoutMs`, or the Run was stopped                 | `unavailable`   | `UNAVAILABLE` with the cause `timeout`                                         |
| A status of 500 or more                                             | `unavailable`   | `UNAVAILABLE` with the cause `upstream`                                        |
| The connection cannot be made secure, such as for a bad certificate | `misconfigured` | `UNAVAILABLE` with the cause `network` and the strategy `manual`               |
| A proxy refuses: 407, or any 4xx for a tunnel                       | `misconfigured` | `UNAVAILABLE` with the cause `network` and the strategy `manual`               |
| A redirect                                                          | `misconfigured` | `UNAVAILABLE` with the cause `upstream` and the strategy `manual`              |
| 429                                                                 | `rate-limited`  | `RATE_LIMITED`; `retryAfterMs` is `null` when the service named no usable time |
| 401                                                                 | `unauthorized`  | `AUTH_REQUIRED`                                                                |
| Another refusal that the request lists                              | `refused`       | Nothing: it is a type error to pass it on, so the command decides              |

On a CLI with `auth` the framework [adds to `AUTH_REQUIRED` how to sign in again](signing-in.md#when-the-service-refuses-the-token), so your command says nothing about it.

After `--timeout` or Ctrl+C the framework [puts its own code](failures.md#a-write-that-was-cut-off) in the place of `UNAVAILABLE`, and keeps the message, the `outcome` and the `command`.

When there is no connection, the message names the address or the host that did not answer. Behind [a proxy](runs.md#behind-a-proxy) that is the proxy. For an `https:` address the proxy opens a tunnel, and `ERR_PROXY_TUNNEL` in the message says that it did not. For an `http:` address the proxy answers in the place of the service, so a 403 of the proxy reads as one of the service.

A redirect is not followed, since that could carry the token to another server. The message names the new address without its query, so that a person can correct the URL. A 3xx without an address, such as 304, is reported in the same way.

What nobody expects throws, and the Run ends in `INTERNAL`: a reply that cannot be read, and a refusal that the request does not list. So a wrong URL is not reported as a product that does not exist. `--debug` prints what was thrown.

## Refusals

A **refusal** is an answer by which the service declines the request and which your command expects. List it in `refusals` by its status or by its name, and the failure has it as `refusal`, typed by your list. Choose the Error code from it, as `product get` does. `message` is what the service says about it.

A status is any 4xx but 401, 407, 408 and 429, which mean [the same for every request](#failures). The name is what the service calls its error. By default that is the `type` of a problem document ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html)), and the message is its `detail`. An address such as `https://example.com/errors/out-of-stock` then stands in the list as it is.

- **A name wins over the status.** When the reply names its error and the name is not listed, it ends in `INTERNAL`, though its status is listed. A name says which kind of 409 it is, and your command was not written for this one. Some frameworks name every error, such as ASP.NET Core with a `type` for each status. List those names, or give the client a `readError` that returns no name for them.
- **The body has to be a JSON object**, also when you list the status. A page in HTML or an empty body is what a wrong URL gives, so it ends in `INTERNAL`. For a service that refuses with an empty body, pass `readError: () => ({})`.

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

Start a server in the test and give its address to [`testCli`](testing.md) as the Setting, such as `env: { SHOP_URL: "http://127.0.0.1:8080", SHOP_TOKEN: "test-token" }`. The command then runs with the real client, and a failure is a reply of your server.
