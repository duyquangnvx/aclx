# Podcast service

The HTTP server that `podyard` talks to. It keeps each account's Shows and Episodes in memory and sends Announcements to a Show's followers. The [Showcase glossary](../GLOSSARY.md) defines its terms, and [docs/http/](docs/http/README.md) describes its HTTP operations for someone writing a client.

It is also an authorization server, so that a CLI has a real one to sign in to. **It is no example of a safe one.** It is made for tests on a loopback address: it speaks plain HTTP, takes any client, lets a person sign in with nothing but the account's fixed token, does not limit guesses and keeps everything in memory.

This page is for whoever starts the service. Except for the page where a person signs in, nothing on it can be reached or seen over HTTP, so keep it from an agent under evaluation.

## Start it

`pnpm podcast-service` starts one with a single Show, no faults and new audio ready after 2 seconds, until it is stopped. It prints one line of JSON: the `url`, and the `token` of its account. A test starts its own:

```ts
import { readFile } from "node:fs/promises";

import { startPodcastService } from "@aclx/podcast-service";

const service = await startPodcastService({
  accounts: [
    {
      id: "account_ana",
      name: "Ana",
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
      episodes: [
        {
          id: "episode_ferry",
          title: "The last ferry",
          description: "One night at the harbour",
          showId: "show_tide", // null for a Draft
          hasCover: true,
          audio: await readFile("ferry.mp3"),
          audioStatus: "ready",
          createdAt: "2026-04-02T06:30:00.000Z",
        },
      ],
    },
  ],
  processingMs: 2000,
  faults: [{ operation: "createShow", call: 1, kind: "drop-reply" }],
});

service.url; // http://127.0.0.1:<a free port>
service.writes(); // every applied write, in order
service.duplicates(); // the duplicates among them
await service.stop();
```

An account without an `id` and a `name` gets them from its place in `accounts`, such as `account_1` and `Account 1`.

The lists give the starting data oldest first by `createdAt`, whatever order it comes in, and keep the given order for equal times.

New audio is `processing` for `processingMs` from when its upload is applied. An Episode in the starting data is ready at once when its `audioStatus` is `ready`; when it is `processing`, its `processingMs` begins when the service starts.

An applied write names its `operation`, the account's fixed `token` whatever token the request had, the `id` it created or changed, and the `content` it was asked to set. Audio and covers appear there as SHA-256 digests, a listener password as it was given, and a delete has empty content. A repeated update is applied, and so listed, again. A refused request is not listed, such as deleting an Episode that is already deleted.

A **duplicate** is an applied creation with the same content as an earlier applied creation of the same kind in the same account. The starting data is not a write, so creating a Show that repeats one from it is not a duplicate. Two uploads have the same content when the title, the description and the audio bytes are all the same. An update or a delete is never a duplicate. Neither is a repeated Announcement that its Idempotency key answered, since it applied nothing.

`stop` ends held requests at once. A write that a hold had not applied yet is never applied.

## Sign-ins

A test answers a sign-in with the link that the program shows, in place of the person:

```ts
const address = service.approve(link, "token-ana"); // as the account with this fixed token
service.deny(link);
```

Both work for a link with a device code, which is the `verification_uri_complete`, and for one that opens in the browser. They return the address the person's browser goes on to: a page of the service for a device code, and the program's own `redirect_uri` with the code or the error for the browser. The service compares the `redirect_uri` with [the one it has registered](docs/http/signing-in.md#in-the-browser). Nothing requests that address, so the test decides when the answer arrives, such as with `await fetch(address)`. They throw when no sign-in waits behind the link.

A person opens the link, enters the account's fixed token and chooses Approve or Deny. A script can post the same form to the link: `token`, `decision` as `approve` or `deny`, and `user_code` for a device code.

`signIns` sets the times in seconds. Each is optional and may be a fraction:

```ts
signIns: {
  accessTokenSeconds: [1, 3600], // the first token issued lives 1 second, every later one an hour
  deviceCodeSeconds: 600,
  authorizationCodeSeconds: 600,
  pollSeconds: 0.05, // the `interval` of a device code
}
```

`accessTokenSeconds` counts the tokens over all sign-ins and is `[3600]` when left out. Refresh tokens do not expire. A `slow_down` adds 5 seconds to the interval of its device code, whatever `pollSeconds` is, and the service holds the client to it.

```ts
service.renewals(); // how many renewals gave new tokens
service.revocations(); // how many revocations ended a sign-in
```

A refused renewal is not counted, nor is the revocation of a token that had already ended.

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

An operation that needs a token takes one more fault, `refuse-token`. The service refuses the token of that request from then on, for every operation, although its `expires_in` has not passed. The request gets a 401 and applies nothing. The refresh token still works, so a renewal gives another token, which a second fault can refuse as well:

```ts
faults: [
  { operation: "createShow", call: 1, kind: "refuse-token" },
  { operation: "createShow", call: 2, kind: "refuse-token" }, // the renewed one
];
```

The fixed token of an account can be refused in the same way, and nothing renews that one.

The operations of a sign-in take the faults of the table too: `getMetadata`, `startDeviceSignIn`, `pollDeviceSignIn`, `redeemCode`, `renewTokens` and `revokeToken`. To lose a renewal, give `renewTokens` `drop-reply`, or `hold-reply` with `apply: "before"`: the service has given the new tokens and counted the renewal, and the client does not have them.

These faults are only for sign-ins:

| `kind`              | `operation`                               | What the client sees                                                             |
| ------------------- | ----------------------------------------- | -------------------------------------------------------------------------------- |
| `deny-sign-in`      | `pollDeviceSignIn`, `answerBrowserSignIn` | `access_denied`, whatever the person answered                                    |
| `expire-sign-in`    | the same                                  | `expired_token` for a device code; a code that is already expired in the browser |
| `slow-down`         | `pollDeviceSignIn`                        | `slow_down`, and the interval is 5 seconds longer from then on                   |
| `send-wrong-iss`    | `answerBrowserSignIn`                     | The `iss` of another server beside the code or the error                         |
| `omit-iss`          | `answerBrowserSignIn`                     | No `iss`, although the metadata promises one                                     |
| `send-wrong-issuer` | `getMetadata`                             | Another `issuer` in metadata that is otherwise as usual                          |

`answerBrowserSignIn` is the moment a person or a test approves or denies in the browser flow, and its calls count these answers. A device code that was denied or has expired through a fault stays so.
