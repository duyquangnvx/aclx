---
title: Use an SDK or a database
description: Give handlers something other than the HTTP client, such as an SDK or a database, and still say after a failure whether the change was made.
---

# Use an SDK or a database

[The HTTP client](connect.md) says after each failure whether the change may have been made. With an SDK, your code has to say so, and only the place that catches the error can tell. Wrap the SDK in a client that returns what each answer means:

```ts
// src/mailer.ts
import type { SignedInView } from "@aclx/core";
import { z } from "zod";

import type { settings } from "./settings.js";

interface Mail {
  readonly to: string;
  readonly text: string;
}

export interface MailSdk {
  send(
    mail: Mail,
    options: { readonly token: string; readonly signal: AbortSignal },
  ): Promise<{ readonly id: string }>;
}

type Sent =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly reason: "no-address" | "not-sent" | "no-reply" };

const NEVER_LEFT = ["ECONNREFUSED", "ENOTFOUND"];
const errorSchema = z.object({ status: z.number().optional(), code: z.string().optional() });

function meaningOf(error: unknown): Sent {
  const { status, code = "" } = errorSchema.parse(error);
  if (status === 422) return { ok: false, reason: "no-address" };
  if (status === undefined && NEVER_LEFT.includes(code)) return { ok: false, reason: "not-sent" };
  if (status === undefined || status >= 500) return { ok: false, reason: "no-reply" };
  throw error;
}

export function createMailer(sdk: MailSdk, { token, signal }: SignedInView<typeof settings>) {
  return {
    send: async (mail: Mail): Promise<Sent> => {
      const bearer = await token();
      if (signal.aborted) return { ok: false, reason: "not-sent" };
      try {
        const { id } = await sdk.send(mail, { token: bearer, signal });
        return { ok: true, id };
      } catch (error) {
        return meaningOf(error);
      }
    },
  };
}

export type Mailer = ReturnType<typeof createMailer>;
```

[The factory](connect.md#the-factory) returns it beside `service`, or alone. A handler then does no more than choose what to report:

```ts
// src/remind.ts
import { fail, next } from "@aclx/core";

import type { Mailer } from "./mailer.js";

export async function remind(mailer: Mailer, id: string, to: string) {
  const sent = await mailer.send({ to, text: `The order ${id} is not paid yet` });
  if (sent.ok) return { mailId: sent.id };
  switch (sent.reason) {
    case "no-address":
      return fail("NOT_FOUND", { message: `Nobody gets mail at ${to}` });
    case "not-sent":
      return fail("UNAVAILABLE", { cause: "network", message: "The mail was not sent" });
    case "no-reply":
      return fail("UNAVAILABLE", {
        cause: "network",
        message: "The mail service did not answer, so the mail may have been sent",
        outcome: "unknown",
        command: next("order get", { id }),
      });
  }
}
```

**The default `outcome` is wrong for a write whose reply was lost**, because `not_applied` tells the caller that a repeat is safe. [failures.md](failures.md#outcome) has the others.

A local database needs less: a call was carried out or it threw. Return `fail()` for what the caller can act on, such as a row that is not there, and let the rest throw. Close it with [`[Symbol.asyncDispose]`](connect.md#the-factory).

## Stop with `signal`

`signal` is aborted when [the Run is stopped](long-work.md#when-the-run-is-stopped). Give it to your client once, beside a limit for each request, and no handler has to pass it on.

- **A request that was cut off** may still have reached the service, so return it as a lost reply like any other. The framework says why it was cut off.
- **When `signal` is aborted before the request**, the request never leaves. Check `signal.aborted` first and return a reason of its own, as above, so that a handler can report `not_applied`.

## Use the token

Do not read the variable of [the sign-in](accounts.md) from `env` yourself. `token()` gives the token, renewed when it has expired:

1. Call `await token()` before the `try` that turns a failed request into a lost reply, and let its error through. The Run then ends with the right code, such as `AUTH_REQUIRED`. When you wrap the error, keep it as the `cause`.
2. After a 401, call `token({ refused })` with the token that was refused, and send the request once more with the one you get. A 401 changed nothing, so this is safe for a write too.
3. When that is a 401 as well, return `fail("AUTH_REQUIRED", { message })`. Say only what happened: the framework adds how to sign in again.

When the command has already changed something, catch the error of `token()` as well, and return a `fail()` that is `partial` and names it.

## Behind a proxy

[A CLI uses the proxy of its environment](connect.md#behind-a-proxy) for `fetch` and Node's `http` and `https`. An SDK that brings an agent of its own needs the proxy in its own options.
