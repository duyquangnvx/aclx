# Podcast service: HTTP

What every operation shares. Each other page in this folder describes the operations of one resource, such as [Shows](shows.md), [Episodes](episodes.md) and [Announcements](announcements.md). [Signing in](signing-in.md) has its own form of requests and errors, and [Account](#account) and [Status](#status) are the operations without a resource.

## Requests

Send a token with every request except the one for the [status](#status): the account's fixed one, or one that a person gave the program by [signing in](signing-in.md). Everything a request reads or changes belongs to that account.

```http
Authorization: Bearer <token>
```

A request body is JSON unless its operation says otherwise. A field or query parameter that an operation does not list is refused with 400.

## Account

`GET /account`

Says whose account the token is for. Answers 200:

```json
{ "id": "account_ana", "name": "Ana" }
```

An account keeps its `id`. Its owner may change the `name`.

## Status

`GET /status`

Says that the service answers, and needs no token. Answers 200:

```json
{ "status": "ok" }
```

## Lists

A list is read page by page, oldest item first.

| Query parameter | Meaning                                                             |
| --------------- | ------------------------------------------------------------------- |
| `limit`         | How many items to return, from 1 to 100; 20 when left out           |
| `cursor`        | The `nextCursor` of the previous page; the first page when left out |

```json
{ "items": [], "nextCursor": null }
```

`nextCursor` is `null` on the last page. Send the same filters with every page.

## Errors

An error is a problem document ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html)) with the media type `application/problem+json`. A `type` of `about:blank` means that the status says it all. Any other `type` names one kind of error, listed with its operation, that a client can branch on. `detail` explains this one case to a person.

```json
{
  "type": "about:blank",
  "title": "Not Found",
  "status": 404,
  "detail": "No Show has the ID show_tide."
}
```

Any operation can answer:

| Status | When                                                                                            |
| ------ | ----------------------------------------------------------------------------------------------- |
| 400    | The body or a query parameter is not valid; `detail` names it                                   |
| 401    | The token is missing or unknown, or it has expired or been revoked                              |
| 429    | Too many requests; `Retry-After` holds the seconds to wait, and the request was not carried out |
| 503    | The service cannot answer now, and the request was not carried out                              |
