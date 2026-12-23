# Podcast service

The HTTP server that `podyard` talks to. It keeps each account's Shows in memory and sends Announcements to their followers. The [Showcase glossary](../GLOSSARY.md) defines its terms, and [docs/http/](docs/http/README.md) describes its HTTP operations for someone writing a client.

This page is for whoever starts the service. Nothing on it can be reached or seen over HTTP, so keep it from an agent under evaluation.

## Start it

```ts
import { startPodcastService } from "@aclx/podcast-service";

const service = await startPodcastService({
  accounts: [
    {
      token: "token-ana",
      senderEmailVerified: true,
      shows: [
        {
          id: "show_tide",
          title: "Tide Tables",
          description: "Life by the sea",
          followerCount: 1200,
          createdAt: "2026-03-01T08:00:00.000Z",
        },
      ],
    },
  ],
  faults: [{ operation: "createShow", call: 1, kind: "drop-reply" }],
});

service.url; // http://127.0.0.1:<a free port>
service.writes(); // every applied write, in order
service.duplicates(); // the duplicates among them
await service.stop();
```

A **duplicate** is an applied creation with the same content as an earlier applied creation of the same kind in the same account. The starting data is not a write, so creating a Show that repeats one from it is not a duplicate. Neither is a repeated Announcement that its Idempotency key answered, since it applied nothing.

`stop` ends held requests at once. A write that a hold had not applied yet is never applied.

## Faults

A fault names an `operation`, which `call` of it to hit, and one `kind`. Calls are counted from 1 over all accounts, and every request for the operation counts, a refused one included.

| `kind`           | Write applied                 | What the client sees                                    |
| ---------------- | ----------------------------- | ------------------------------------------------------- |
| `drop-reply`     | yes                           | Connection closed without a reply                       |
| `drop-request`   | no                            | The same                                                |
| `hold-reply`     | yes, before or after the hold | The reply after `holdMs`, or its own timeout            |
| `garble-reply`   | yes                           | The usual status and headers with a body it cannot read |
| `limit-rate`     | no                            | 429 with `retryAfterSeconds` in `Retry-After`           |
| `be-unavailable` | no                            | 503                                                     |

`hold-reply` takes `apply: "before"` or `apply: "after"`. The request is still being processed until the hold ends, and a write set for after the hold is applied even when the client has stopped waiting. An Announcement repeated with its Idempotency key during the hold answers 409.
