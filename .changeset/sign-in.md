---
"@aclx/core": minor
---

An app can require a sign-in: `defineCli({ settings, auth: { server: "url", methods: ["browser", "device", "token"], load: () => import("./auth.js") } })`. Every command then needs an access token, and the framework gives the Dependencies factory `token()`, which returns it. Type the factory's parameter as `SignedInView<typeof settings>`. `server` is the key of the Setting with the address of the service, and the module of `load` default-exports a function from the Settings (`SettingsOf<typeof settings>`) to `AuthOptions<"browser" | "device" | "token">`, whose parameter is the same methods. For `browser` and `device` it gives `issuer`, or `endpoints` for a server without metadata, with `clientId`, `scopes` and an optional `clientSecret`. An optional `identify` asks the service whose token it is. The new page `docs/signing-in.md` describes all of it.

With the method `browser`, a person signs in through a link that they open on the machine that runs the CLI, with PKCE and a redirect to `127.0.0.1` ([RFC 8252](https://www.rfc-editor.org/rfc/rfc8252.html)). Register the redirect address `http://127.0.0.1/callback/<host of the issuer>` at your server. An approval that comes before the CLI listens is not lost: the person reloads the page. With the method `device`, they open a link on any device and compare a code ([RFC 8628](https://www.rfc-editor.org/rfc/rfc8628.html)). `self auth login` uses the first of the `methods`, or the one that `--method` names, and returns the link at once, and `self auth finish`, which it gives under `next`, waits for the approval and stores the Sign-in with the Profile. A `finish` that was stopped or timed out is repeated without a new approval. One that is waiting goes on when another `login` replaces the link with one for the same server, and succeeds when a person gives a token for the same server instead. After a `logout` it ends in `AUTH_REQUIRED`. An approval that arrives in the browser is stored before the page says so, also when the Run is stopped meanwhile. No output holds the device code or the PKCE verifier.

With the method `token`, a person stores a token that they already have through `self auth login --token-file <path|->`.

`self auth logout` and `self profile delete` end the Sign-in at the server, when it has an endpoint for that, and always remove it here. A `login` whose Profile is deleted meanwhile fails with `NOT_FOUND`. The warning `REVOKE_FAILED` says that the server did not confirm it. The Sign-in is kept in a file that only the user can read. `self profile list` and `show` say which account each Profile is signed in to, and no command prints a token. Without any Profile, `login` creates `default`.

A stored token goes only to the server it was stored for. When a variable names another server the Run ends in `USER_ACTION_REQUIRED`, and when the Profile's value was changed in `AUTH_REQUIRED`, both before the factory is called. No token goes to an `http:` address, except on the same machine.

The environment variable `<NAME>_TOKEN`, such as `SHOP_TOKEN`, signs in one Run. That Run uses no Profile, and fails with `USER_ACTION_REQUIRED` when `--profile` or `<NAME>_PROFILE` names one as well. `--context` lists the variable under `environment`.

The framework renews an access token that has expired or is about to, before the factory is called and inside `token()`, once for all processes that need it. A renewal that has started is finished and stored before the process ends, also when the Run is stopped meanwhile, which takes 10 seconds at most. When the server cannot be reached the Run ends in `UNAVAILABLE`, when the Sign-in cannot be written in `USER_ACTION_REQUIRED`, and when the server has ended the Sign-in in `AUTH_REQUIRED`. A token from `<NAME>_TOKEN` is never renewed.

Without a sign-in a command ends in `AUTH_REQUIRED` with the `outcome` `not_started`, before the factory is called, and suggests `self auth login`. `--schema` lists the code for every command of such a CLI, and `UNAVAILABLE` too with the method `browser` or `device`. A typed run of `testCli` has them too.

A command that needs no account declares `auth: false`. It runs without a sign-in and gets the token when there is one. When it calls `token()` without a sign-in and lets the error through, the Run ends in `AUTH_REQUIRED` and not in `INTERNAL`, also when a client wrapped the error and kept it as the `cause`.

What `--debug` prints of an error has `***` in place of the token, and of a refresh token that the framework got in that Run.
