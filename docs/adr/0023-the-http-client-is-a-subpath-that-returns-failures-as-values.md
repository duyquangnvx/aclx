# The HTTP client is a subpath of core that sends a request once and returns its failures as values

An app that calls a service gets its client from `@aclx/core/http`. `createHttpClient` makes one for the Dependencies, a handler sends a request with `read` or `write` and gets the parsed reply or a failure as a tagged union, and `httpFail` turns that failure into the `fail()` of the command. Before this, each app wrote the same few hundred lines to tell a refused request from a lost one, and the rules drifted apart: three CLIs on the owner's earlier framework [mapped the same statuses to different codes](https://github.com/duyquangnvx/agentcli/blob/main/docs/adr/0039-an-api-client-subpath-on-fetch.md). The reason is that CLIs agree and apps hold less code. It is not that an agent cannot write such a client: in an [authoring trial](https://github.com/duyquangnvx/issues/issues/1144) one did.

## Where it lives

- **It is a subpath and no package.** _aclx choice_: it has no dependency of its own, so the test of [ADR 0012](0012-one-package-one-entry-and-a-dependency-test-for-splitting.md) keeps it in core. Only an app that imports it loads it: neither the root entry nor the fast path of the Discovery flags ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)) does.
- **It uses `node:http` and `node:https`, not `fetch`.** `fetch` follows redirects and [repeats a request that was answered with 421](https://fetch.spec.whatwg.org/#http-network-or-cache-fetch), so nobody could say how often a request was sent. It also hides at which point a connection failed, which decides whether the service can have seen the request.
- **It uses Node's global agents and has none of its own**, so its requests take the proxy that the framework reads from the environment ([ADR 0024](0024-a-cli-uses-the-proxy-that-its-environment-names.md)).
- **It does one request**: the address, the token, the time limit, the body, the reply and what a failure means. Paging, cookies, a cache and typed paths stay out, since the apps we know differ in them.
- **It asks for a reply without compression**, with `Accept-Encoding: identity`. _Normative_: without the header a server may choose any coding ([RFC 9110 §12.5.3](https://www.rfc-editor.org/rfc/rfc9110.html#section-12.5.3)), and `node:http` decodes none.

## Failures

- **A failure that the client knows is returned, and what nobody expects is thrown.** _aclx choice_, in line with [ADR 0008](0008-expected-failures-are-returned-from-a-closed-catalog.md). A throw that core settles for every failure would be shorter, but a handler would easily forget what only it can say about a failure. A reply that cannot be read, a status that nobody listed and a path that cannot be sent are bugs or a wrong URL, so they are thrown and end in `INTERNAL`. `httpFail` therefore never throws.
- **`httpFail` has a type with the codes it can return**, so a command that does not declare them is a type error, and `--schema` stays true.
- **No connection, a lost reply, the time limit and a 5xx are `UNAVAILABLE`, a 429 is `RATE_LIMITED`, and a 401 is `AUTH_REQUIRED`.** _Guidance_: these are the meanings that [RFC 9110 §15](https://www.rfc-editor.org/rfc/rfc9110.html#section-15) and [RFC 6585 §4](https://www.rfc-editor.org/rfc/rfc6585.html#section-4) give the statuses.
- **A status outside 100 to 599 counts as a 5xx**, as [RFC 9110 §15](https://www.rfc-editor.org/rfc/rfc9110.html#section-15) recommends. _Normative_.
- **A 408 is `UNAVAILABLE` and no refusal.** _Guidance_: the server did not receive a complete request, and the client may repeat it ([RFC 9110 §15.5.9](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5.9)). A server also sends it on an idle connection, where it reads as the reply to the next request.
- **No secure connection, a redirect and a proxy that refuses advise `manual`**, since a repeat fails in the same way. _aclx choice_. A proxy refuses with a 407, or with any 4xx to the request for a tunnel. For an `http:` address its 403 cannot be told from one of the service.
- **An insecure connection is known by its error code.** Through a proxy Node hands out no socket before the handshake with the service is over, and with TLS 1.3 a service refuses a missing client certificate only after the handshake.
- **The time limit and a stopped Run end the request in every phase**, also while a proxy opens its tunnel. Until then Node only marks an aborted request and leaves its socket open, and an open socket keeps the process alive. The client takes that socket from Node's [diagnostics channel](https://nodejs.org/download/release/v24.16.0/docs/api/diagnostics_channel.html#event-netclientsocket) `net.client.socket` and destroys it. The channel is marked as experimental, so tests with a real process hold it.
- **The status counts when it says all there is to say**, as for a 401, a redirect or a 5xx, though the rest of the reply is lost. _aclx choice_.
- **A date in `Retry-After` counts from the `Date` of the same reply** when it has one, so a wrong clock on the caller's machine does not change the wait. _aclx choice_: [RFC 9110 §10.2.3](https://www.rfc-editor.org/rfc/rfc9110.html#section-10.2.3) does not say what to compare it with. A value that is neither form counts as missing.

## What a failure says about the change

- **The app says whether a request changes something, with `read` or `write`.** _aclx choice_: the method does not decide it, since some services search with POST. After `read` every failure is `not_applied`.
- **After `write` a failure is `not_applied` only when that is certain, and `unknown` otherwise.** _aclx choice_: a caller repeats a call on `not_applied`, so a wrong one makes a change twice, while a wrong `unknown` costs a look.
- **It is certain while there was no connection**, or none that was secure, also when the time limit ran out or the Run was stopped then. Node writes nothing of a request before that. A connection that was used before counts as one, so a request that finds it closed is `unknown`.
- **An alert that ends the TLS handshake is certain too, though it comes after the request was written.** With TLS 1.3 the service checks the certificate of the client after Node calls the connection ready. Only `certificate_required` is read so, which [RFC 8446 §6.2](https://www.rfc-editor.org/rfc/rfc8446.html#section-6.2) keeps for a client without a certificate. _Normative_. Any other error of TLS on such a connection is `unknown`.
- **A 401 changed nothing** ([RFC 9110 §15.5.2](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.5.2)), nor did a 408, whose service did not receive the whole request. _Normative_. That 429 and the other 4xx changed nothing is a _common pattern_. A Refusal can still tell of an earlier request, such as the one with the same Idempotency key, so the handler has the last word.
- **A 5xx is `unknown`, 503 included**, unless the client declares the status in `notAppliedStatuses`. _aclx choice_: HTTP does not promise that a 503 changed nothing, and a gateway sends one too. Some services do promise it, such as the one of the Showcase.
- **A redirect is `unknown`, but for 307 and 308.** A 303 commonly answers a POST that was carried out ([RFC 9110 §15.4.4](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.4.4)), and services use 301 and 302 for the same. A 307 and a 308 ask for the same request elsewhere, so it was not carried out here. _Guidance_.
- **What is thrown after `write` is `unknown`**, as [every throw in a command that changes something](0008-expected-failures-are-returned-from-a-closed-catalog.md) is. That includes a 2xx that cannot be read, where the change was most likely made, and a refusal that nobody listed.
- **`httpFail` leaves out the `command` when the `outcome` is `not_applied`**, so that a handler can always name the check. _aclx choice_.
- **After an `unknown` too, a redirect and an insecure connection advise `manual`**, and not `reconcile`. _aclx choice_: a repeat fails in the same way, and the check that the `command` names is likely to as well.

## A request

- **A body is an object or an array, sent as JSON.** _aclx choice_: a text is a type error, since it is mostly JSON that was already written out. The length is always given, because Node sends the body of a DELETE [without any framing](https://github.com/nodejs/node/blob/v24.16.0/lib/_http_outgoing.js) otherwise.
- **An Idempotency key is sent as `Idempotency-Key`, as a string of a structured field**, so in double quotes. _Draft_: [the IETF draft](https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/) defines it so. A service that compares keys as they come sees the same one each time. One that accepts only a bare UUID, for example, refuses it.

## Redirects

The client follows none and sends nothing to the new address. _aclx choice_: [RFC 9110 §15.4](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.4) allows it either way, and following one could carry the token to another server. The message names the new address, so that a person can correct the URL. It leaves out the query, which can hold a signature that gives access.

## Refusals

- **A request lists the Refusals it can get**, by status or by name, and the handler chooses the Error code. _aclx choice_: the client never makes a 404 a `NOT_FOUND` by itself, because it also comes from a wrong URL.
- **401, 407, 408 and 429 cannot be listed.** They mean the same for every request, so the client gives them their code. _aclx choice_.
- **The name is the `type` of a problem document and the message its `detail`.** _Normative_: [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html). An API with another form gives the client an error reader.
- **A name wins over the status**: when the reply names its error and that name is not listed, a listed status does not match either. _aclx choice_, from [RFC 9457 §3.1.1](https://www.rfc-editor.org/rfc/rfc9457.html#section-3.1.1), which makes `type` the primary identifier. A handler that knows one kind of 409 would otherwise tell the caller something wrong about another. The cost: ASP.NET Core sends a `type` with every error that says no more than its status, so its names have to be listed, or an error reader has to leave them out. The thrown error names the status, the name and both ways out.
- **The body of a refusal has to be a JSON object by default**, also when it is matched by status. _aclx choice_: the 404 of a wrong URL is mostly a page in HTML or empty, and would be reported as a missing item. The media type is not checked, since services send problem documents as `application/json` too. The cost: a service that refuses with an empty body needs an error reader, which the thrown error says.

## Considered Options

- An Extension package `@aclx/http`: a second version to keep in step with core, for no dependency saved.
- A client on `fetch` with `redirect: "manual"`: the 421 stays, and its errors say less.
- Failures as `unreadable` values too, as the Showcase had them: every caller would unwrap a case that only `INTERNAL` can report.
- A listed status that matches whatever the name says: no work for ASP.NET Core, and a wrong statement where a service names two kinds of 409.
- Following redirects to the same origin: no service we know needs it, and the URL stays wrong.
