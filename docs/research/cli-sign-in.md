# Sign-in for CLIs that agents call: cited facts

Checked on 2026-12-26. Sources are RFC text, vendor docs and source code at the pinned commits listed at the end. GitHub issues are used only as evidence of what people ran into. Lines marked **Inference** are mine, not a source's.

No CLI login was run. "Behaves" means "the source or the docs say so".

## Summary of what would change a design

1. **Four CLIs already split sign-in into two calls: Stripe, Netlify, Supabase, Firebase.** The first call returns the URL (and a code) and exits; the second completes. All four did it for agents, all in 2026.
2. **RFC 10027 (BCP 247, August 2026) is new and restricts the device flow.** Cross-device protocols "SHOULD NOT be used for same-device scenarios". `gh`, `vercel` and `docker` use the device flow by default even when the browser is on the same machine.
3. **A device flow, a server-side ticket and a pasted code can all be split into two processes. A loopback sign-in cannot, unless something keeps listening.** I found no CLI that detaches a listener.
4. **Google's device flow covers only seven scopes**, so a Google CLI that needs anything else must use loopback or a hosted page that shows a code.
5. **With rotating refresh tokens, a refresh is a critical section across processes, and a kill in the middle of it loses the login.** `gh` ignores SIGINT, SIGTERM and SIGHUP during the exchange. That conflicts with a 500 ms grace period.
6. **An environment token beats the stored sign-in in the seven CLIs where I checked it**, but `login` and `logout` then do five different things.

## 1. Standards

### RFC 8628, device authorization grant

| Provision                                                           | Level                        | Text or content                                                                                                                                                         |
| ------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [§1](https://www.rfc-editor.org/rfc/rfc8628.html#section-1)         | statement                    | "The device authorization grant is not intended to replace browser-based OAuth in native apps on capable devices like smartphones. Those apps should follow … RFC8252." |
| [§3.2](https://www.rfc-editor.org/rfc/rfc8628.html#section-3.2)     | REQUIRED                     | `device_code`, `user_code`, `verification_uri`, `expires_in`                                                                                                            |
| [§3.2](https://www.rfc-editor.org/rfc/rfc8628.html#section-3.2)     | OPTIONAL                     | `verification_uri_complete`, `interval`. "If no value is provided, clients MUST use 5 as the default"                                                                   |
| [§3.3](https://www.rfc-editor.org/rfc/rfc8628.html#section-3.3)     | advice (lower-case "should") | `device_code` "is not intended for the end user directly; thus, it should not be displayed during the interaction"                                                      |
| [§3.3.1](https://www.rfc-editor.org/rfc/rfc8628.html#section-3.3.1) | MAY / MUST                   | A client MAY present `verification_uri_complete`, but "Clients MUST still display the `user_code`", so the person can compare it                                        |
| [§3.5](https://www.rfc-editor.org/rfc/rfc8628.html#section-3.5)     | MUST                         | Wait at least `interval` between polls. On `slow_down`, "the interval MUST be increased by 5 seconds for this and all subsequent requests"                              |
| [§3.5](https://www.rfc-editor.org/rfc/rfc8628.html#section-3.5)     | MUST                         | On a connection timeout, reduce the polling frequency; exponential backoff is RECOMMENDED                                                                               |
| [§3.5](https://www.rfc-editor.org/rfc/rfc8628.html#section-3.5)     | MAY / SHOULD                 | On `expired_token` the client MAY start again, but SHOULD wait for the user to act first, to avoid needless polling                                                     |
| [§5.4](https://www.rfc-editor.org/rfc/rfc8628.html#section-5.4)     | RECOMMENDED                  | Tell the person they are authorizing a device and have them confirm it is in their possession. "Particularly important" with `verification_uri_complete`                |
| [§4](https://www.rfc-editor.org/rfc/rfc8628.html#section-4)         | OPTIONAL                     | `device_authorization_endpoint` in the server metadata                                                                                                                  |

### RFC 10027 / BCP 247, security of cross-device flows (August 2026)

[RFC 10027](https://www.rfc-editor.org/rfc/rfc10027.html) names RFC 8628 as in scope.

- [§5](https://www.rfc-editor.org/rfc/rfc10027.html#section-5): "Cross-device protocols SHOULD NOT be used for same-device scenarios." It points same-device cases to the authorization code grant. A server "MAY choose to block cross-device protocols used in same-device scenarios".
- [§2](https://www.rfc-editor.org/rfc/rfc10027.html#section-2): implementers MUST assess the risk, and SHOULD avoid cross-device flows when the risks cannot be mitigated.
- [§6.2.1.5](https://www.rfc-editor.org/rfc/rfc10027.html#section-6.2.1.5), on the device grant: "Only use this protocol if other cross-device protocols are not viable", avoid it for sensitive resources, and "Do not use for same-device scenarios".
- The text says nothing about CLIs, terminals or agents.

**Inference:** an agent on the person's own laptop is a same-device case, so loopback is the preferred flow there. An agent on a remote machine or in a container is cross-device. The CLI often cannot tell which one it is in.

### RFC 8252, native apps

- [§6](https://www.rfc-editor.org/rfc/rfc8252.html#section-6): public native clients MUST implement PKCE.
- [§7.3](https://www.rfc-editor.org/rfc/rfc8252.html#section-7.3): "The authorization server MUST allow any port to be specified at the time of the request for loopback IP redirect URIs". Real servers break this: Cloudflare is fixed to `localhost:8976` ([docs](https://developers.cloudflare.com/workers/wrangler/commands/general/)).
- [§8.3](https://www.rfc-editor.org/rfc/rfc8252.html#section-8.3): "Clients should open the network port only when starting the authorization request and close it once the response is returned." `localhost` is NOT RECOMMENDED; use `127.0.0.1` or `[::1]`.
- [§8.5](https://www.rfc-editor.org/rfc/rfc8252.html#section-8.5): a secret shipped in an app "should not be treated as confidential". A server that still requires one MUST treat the client as public.
- [§8.9](https://www.rfc-editor.org/rfc/rfc8252.html#section-8.9): `state` RECOMMENDED; reject a response whose `state` does not match.
- [§8.10](https://www.rfc-editor.org/rfc/rfc8252.html#section-8.10): a distinct redirect URI per authorization server is REQUIRED, and the client MUST check the response arrived on the right one.

### RFC 9700 / BCP 240, OAuth security

- [§2.1.1](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1.1): public clients MUST use PKCE. "Currently, S256 is the only such method" that does not expose the verifier.
- [§2.1](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1): clients MUST prevent CSRF. PKCE MAY cover it once the server is known to support PKCE. A client that talks to more than one server MUST defend against mix-up and SHOULD use `iss`.
- [§2.2.2](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.2.2): "Refresh tokens for public clients MUST be sender-constrained or use refresh token rotation".
- [§4.14.2](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2), on reuse: the server "cannot determine which party submitted the invalid refresh token, but it will revoke the active refresh token", which forces "the legitimate client to obtain a fresh authorization grant". So two parallel processes look like a thief.

### Other RFCs

- **RFC 7009, revocation.** [§2](https://www.rfc-editor.org/rfc/rfc7009.html#section-2): servers MUST support revoking refresh tokens, SHOULD support access tokens. [§2.2](https://www.rfc-editor.org/rfc/rfc7009.html#section-2.2): 200 also for a token that is already invalid. [§2.2.1](https://www.rfc-editor.org/rfc/rfc7009.html#section-2.2.1): on 503 the client "must assume the token still exists and may retry".
- **RFC 8414, metadata.** [§3.3](https://www.rfc-editor.org/rfc/rfc8414.html#section-3.3): the returned `issuer` MUST be identical to the one asked for, or the data MUST NOT be used. [§2](https://www.rfc-editor.org/rfc/rfc8414.html#section-2): `revocation_endpoint` and `grant_types_supported` are OPTIONAL.
- **RFC 9207, `iss`.** [§2.4](https://www.rfc-editor.org/rfc/rfc9207.html#section-2.4): clients MUST compare `iss` by simple string comparison and MUST reject a mismatch. They MUST also reject a missing `iss` from a server known to send it.

### OAuth 2.1

Still an Internet-Draft: [draft-ietf-oauth-v2-1-18](https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/), dated 2026-12-11, expires 2027-06-14, a working group document not yet sent to the IESG. It must be labelled draft.

Revision 18 states the lost-response case in §4.3.3: "a failure to deliver the refresh token response (e.g., due to a network error) can leave the client holding only an invalidated refresh token, forcing a new authorization flow."

## 2. Sign-in without a TTY

### Overview

| CLI             | Default flow                            | No TTY                                                                                            | Two calls                         |
| --------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------- |
| `stripe`        | device flow                             | JSON with URL, code and `next_step`, then exits                                                   | **yes**                           |
| `netlify`       | browser + server ticket                 | opens a browser and blocks; if none opens, prints the ticket and exits                            | **yes** (`--request` / `--check`) |
| `supabase`      | browser + pasted code                   | fails with a missing-token error; in a rollout group, returns a link                              | **yes**, limited rollout          |
| `firebase`      | loopback                                | prints URL and next command as prose, exits 0                                                     | **yes**                           |
| `gh`            | device flow                             | prints code and URL on stderr, blocks                                                             | no                                |
| `vercel`        | device flow                             | prints URL, tries a browser, blocks                                                               | no                                |
| `wrangler`      | loopback, port 8976                     | blocks 120 s; `--device` blocks up to 300 s                                                       | no                                |
| `aws sso login` | loopback + PKCE                         | blocks up to 10 min; `--use-device-code`                                                          | no                                |
| `aws login`     | loopback; `--remote` pastes a code      | prompts on stdin with `--remote`                                                                  | no                                |
| `az`            | browser or WAM                          | falls back to device flow when no browser opens, blocks                                           | no                                |
| `codex`         | loopback, port 1455                     | prints URL on stderr, blocks; `--device-auth`                                                     | no                                |
| `docker`        | device flow                             | fails: "cannot perform an interactive login from a non-TTY device" ([login.go:239][docker-login]) | no                                |
| `gcloud`        | browser (loopback, inferred)            | `--no-browser` and `--no-launch-browser` prompt for a paste                                       | no                                |
| `claude`        | loopback, with a paste prompt beside it | `claude auth login` reads the code from stdin                                                     | no                                |

### The four that split

**Stripe.** `stripe login --non-interactive` "Prints a JSON object containing a browser_url, a verification_code … and a next_step command, then exits immediately. Activates automatically when stdin is not a terminal" ([login.go:79-88][stripe-login], [docs](https://docs.stripe.com/cli/login)). It also activates when an AI agent is detected on a TTY ([login_helpers.go:10][stripe-helpers]).

- Added in [stripe-cli#1511](https://github.com/stripe/stripe-cli/pull/1511), March 2026, "to support agent- and script-driven login flows".
- The second call blocks until approval, denial or expiry.
- For the device flow, `device_code` is **not** in the output. It is saved in `oauth_pending.json`, mode 0600, and `next_step` is just `stripe login --complete-device` ([oauth_pending.go:48-89][stripe-pending]).
- There is one pending slot. A second start overwrites the first; the source calls this a race "that isn't worth solving with cross-process locking" ([oauth_pending.go:56][stripe-pending]).
- An interrupted wait keeps the pending state: "the device code is still good, so leave the pending state for a later retry" ([login.go:245-283][stripe-poll]). Denial or expiry clears it.
- A non-blocking single check exists too, for plugins only ([stripe-cli#2058](https://github.com/stripe/stripe-cli/pull/2058)).
- The help says to run `next_step` immediately; the docs page says to run it after approval. They disagree.
- The second call prints prose, not JSON.

**Netlify.** `netlify login --request <message>` returns `ticket_id`, `url`, `check_command` and `agent_next_steps`: "Give the URL to the user so they can authorize. Then poll the check_command for up to ten minutes … or wait for them to tell you" ([login-request.ts:21-25][netlify-request]).

- `netlify login --check <ticket-id>` checks **once** and answers `pending`, `denied` or `authorized` ([login-check.ts:22-57][netlify-check]). All three exit 0.
- State lives on the server; the ticket id is in the command.
- It is Netlify's own ticket API, not RFC 8628.
- Netlify first skipped the browser whenever there was no TTY, then reversed that a month later: "Try browser-based auth first in non-interactive environments", for "agents that allow a graceful timeout" ([netlify/cli#8167](https://github.com/netlify/cli/pull/8167)).

**Supabase.** An agent without a terminal gets `login_url`, `session_id` and `next_command: "supabase login --session <id> --code <code>"` ([login.handler.ts:145-150][supabase-login]). The person reads a code in the browser and gives it to the agent.

- This is an A/B test, not the general behaviour ([supabase/cli#8092](https://github.com/supabase/cli/pull/8092)). Everyone else gets an error plus a hint to ask the person to run `supabase login`.
- One file per session, valid for one hour, so parallel sign-ins do not collide ([relay-login.ts:13-14][supabase-relay]).
- Supabase's own numbers: no TTY or JSON output with no token is "roughly four in five failed agent login runs" ([supabase/cli#8119](https://github.com/supabase/cli/pull/8119)).

**Firebase.** `firebase login --non-interactive` prints a session ID and URL and exits; `firebase login <authorizationCode>` completes ([login.ts:30-95][firebase-login], [firebase-tools#10777](https://github.com/firebase/firebase-tools/pull/10777)).

- It is authorization code + PKCE through a Google-hosted page that shows the code. The PKCE verifier is saved between the calls, in one slot.
- Before July 2026 the same command failed: "Cannot run login in non-interactive mode."
- A wrong code deletes the pending state, so the person must start again.

### What agents run into

- **The tool call times out first.** Claude Code's Bash tool defaults to two minutes and caps at ten ([tools reference](https://code.claude.com/docs/en/tools-reference#timeout-and-output-limits)). `aws` and `codex --device-auth` wait up to 10 and 15 minutes.
- **The URL is invisible until the process ends.** **Inference:** a harness that returns output only at exit cannot show the URL of a blocking login. The person sees it only if the harness streams output or runs the command in the background.
- **A prompt that nobody can answer.** `claude mcp login` aborted when stdin was not a TTY, although the loopback callback alone would have completed it ([claude-code#90906](https://github.com/anthropics/claude-code/issues/90906), closed). The report's point: "the gate is the presence of a TTY, not the presence of a human".
- **The wrong browser opens.** Over SSH, `gh` opened a text browser on the remote host and appeared stuck ([cli/cli#13445](https://github.com/cli/cli/issues/13445), open).
- **The callback is unreachable.** Wrangler's docs: in a container, "even after authorizing the connection, your login command will hang" ([docs](https://developers.cloudflare.com/workers/wrangler/commands/general/)).
- **stdin left open.** `gh auth login --with-token` waits forever on a terminal stdin ([cli/cli#9789](https://github.com/cli/cli/issues/9789), open). `codex` refuses instead ([login.rs:415-420][codex-login]).

## 3. Loopback

### How CLIs handle "the listener must live, but the URL is needed now"

| Pattern                                              | Who                                                                                                   | Browser on another machine     |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------ |
| One blocking process, URL printed early              | `wrangler`, `aws`, `codex`, `az`, `firebase`                                                          | No, unless a port is forwarded |
| Provider-hosted page shows a code, person pastes it  | `firebase`, `aws login --remote`, `gcloud --no-launch-browser`, `claude`                              | Yes                            |
| Redirected `localhost` URL pasted or fetched by hand | `gcloud --no-browser`, `wrangler` (documented `curl` workaround)                                      | Yes                            |
| Device flow instead                                  | `wrangler --device`, `codex --device-auth`, `aws sso login --use-device-code`, `az --use-device-code` | Yes                            |
| Detached listener                                    | **none found**                                                                                        | –                              |

- `gcloud auth login --no-browser` needs gcloud on the second machine too. It prints a `gcloud auth login --remote-bootstrap="…"` command to run there, and the resulting `https://localhost…` URL is pasted back ([reference](https://docs.cloud.google.com/sdk/gcloud/reference/auth/login)).
- `gcloud auth login --no-launch-browser` needs only a browser there; a code is pasted back.
- `aws login --remote` "Disables the local callback server" and takes a base64 code that carries both `state` and `code`. It uses a separate client ID, so an administrator can allow one mode and not the other ([docs](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sign-in.html), [utils.py:42-43][aws-login-utils]).
- `aws` moved its default from the device flow to loopback + PKCE in version 2.22.0; the docs say PKCE URLs "must be opened on the same device" ([docs](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-sso.html)).

**Inference:** in two calls, loopback needs either a detached listener or a paste-back. With paste-back, the start call saves `state` and the verifier, the browser lands on a dead `127.0.0.1` URL, and the person copies that URL to the agent. No provider support is needed, but the person sees an error page.

### Providers that restrict the device flow

**Google.** "The OAuth 2.0 flow for devices is supported only for the following scopes" ([Allowed scopes](https://developers.google.com/identity/protocols/oauth2/limited-input-device#allowedscopes), page updated 2026-11-19):

- `email`, `openid`, `profile`
- `https://www.googleapis.com/auth/drive.appdata`, `https://www.googleapis.com/auth/drive.file`
- `https://www.googleapis.com/auth/youtube`, `https://www.googleapis.com/auth/youtube.readonly`

So Gmail, Calendar, full Drive, Sheets, Cloud and `youtube.upload` are out. Google also deviates from RFC 8628: the field is `verification_url`, and the poll takes a `client_secret`.

Google removed its own copy-paste redirect (OOB) because it "poses a remote phishing risk"; all clients were blocked by 2023-01-31 ([migration guide](https://developers.google.com/identity/protocols/oauth2/resources/oob-migration)). A desktop client is left with loopback, or with a redirect page that the developer hosts, as Firebase does.

**Microsoft Entra** does not restrict scopes, but tenants can block the flow, and Microsoft advises it: "get as close as possible to a unilateral block on device code flow" ([docs](https://learn.microsoft.com/en-us/entra/identity/conditional-access/policy-block-authentication-flows)). A device-flow-only CLI fails in such tenants.

**OpenAI** needs device login switched on in the account or workspace settings first ([docs](https://developers.openai.com/codex/auth)).

## 4. A token the person already has

### Where the secret enters, and whether it is stored

| CLI                                    | Entry                                                       | Stored                                        |
| -------------------------------------- | ----------------------------------------------------------- | --------------------------------------------- |
| `gh auth login --with-token`           | stdin                                                       | yes, keyring, else plain file                 |
| `docker login --password-stdin`        | stdin; `-p` warns "insecure" ([login.go:132][docker-login]) | yes, credential store                         |
| `codex login --with-api-key`           | stdin; refuses a TTY                                        | yes                                           |
| `supabase login`                       | `--token`, piped stdin, or `SUPABASE_ACCESS_TOKEN`          | yes, even from the variable                   |
| `stripe login --interactive`           | prompt                                                      | yes                                           |
| `stripe --api-key`, `STRIPE_API_KEY`   | flag, variable                                              | no                                            |
| `netlify --auth`, `NETLIFY_AUTH_TOKEN` | flag, variable                                              | no                                            |
| `vercel --token`, `VERCEL_TOKEN`       | flag, variable                                              | no                                            |
| `wrangler` with `CLOUDFLARE_API_TOKEN` | variable                                                    | no                                            |
| `claude setup-token`                   | prints a one-year token, "without saving it"                | no; the person sets `CLAUDE_CODE_OAUTH_TOKEN` |

What they share: a token to be **stored** comes through stdin, and a token to be **used once** comes through a variable. Docker gives the reason: stdin "prevents the password from ending up in the shell's history" ([docs](https://docs.docker.com/reference/cli/docker/login/#password-stdin)).

### Which wins, and what login and logout then do

The environment wins over the stored sign-in in `gh` ([docs](https://cli.github.com/manual/gh_help_environment)), `stripe` ([profile.go:447][stripe-profile]), `netlify` ([command-helpers.ts:139-154][netlify-token]), `vercel`, `wrangler`, `docker` ([warning.go][docker-warning]) and `claude` ([docs](https://code.claude.com/docs/en/authentication#authentication-precedence)).

Flag against variable: `netlify` puts the flag first. `stripe` puts the variable first, and its help says so ([root.go:359][stripe-root]).

| CLI        | `login` with an environment token                                                                                                    | `logout` with an environment token                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| `gh`       | refuses, exit 1: "first clear the value from the environment" ([login.go:240][gh-login])                                             | refuses, exit 1                                               |
| `vercel`   | refuses, exit 2, with JSON whose `next` has the command and "After unsetting VERCEL_TOKEN" ([reject-passed-token.ts][vercel-reject]) | refuses, exit 2                                               |
| `wrangler` | logs an error, does nothing; the handler ignores the result, so it appears to exit 0 ([flow.ts:243-251][wr-flow])                    | logs a message, does nothing                                  |
| `netlify`  | "Already logged in via process.env.NETLIFY_AUTH_TOKEN", exit 0                                                                       | deletes the stored token, then says the variable is still set |
| `docker`   | warns "is set and takes precedence", goes on                                                                                         | same warning, goes on                                         |
| `stripe`   | no check found                                                                                                                       | clears the stored login; no mention of the variable           |

Vercel gives the best reason to refuse: with a passed token, `logout` "would revoke that token and keep your saved login".

Status commands name the source of the credential: `gh auth status` prints it per account, and `claude auth status` returns `authMethod` in JSON and exits 1 when signed out ([docs](https://code.claude.com/docs/en/cli-reference)). `gh auth status --json` always exits 0, even when signed out ([status.go][gh-status]).

### Logout and revocation

- `gh` revokes; if revoking fails, it keeps the local credential and fails. `--no-revoke` skips it ([logout.go][gh-logout]).
- `stripe` warns and clears anyway ([logout.go][stripe-logout]).
- `docker` erases first, then revokes, and warns if that fails ([manager.go][docker-manager]).

## 5. Refresh under parallel calls

### What each CLI does

| CLI         | Across processes                                                                                                                               | On `invalid_grant`                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `gh`        | file lock on `refresh.lock` in the state directory, 60 s                                                                                       | re-reads at 0, 250 and 750 ms, adopts a peer's token; deletes only if it held the lock |
| `vercel`    | lock file, stale after 30 s, waits 10 s, then goes on without it                                                                               | re-reads the saved login                                                               |
| `az` (MSAL) | file lock on cache **writes** only                                                                                                             | –                                                                                      |
| `wrangler`  | **no lock, on purpose**; re-reads expiry and token together just before the exchange                                                           | rejected; asks for a new login                                                         |
| `codex`     | lock on **saving** only; "network requests never hold it" ([storage_commit.rs:1-3][codex-commit]). Re-reads the file before the exchange       | "your refresh token was already used. Please log out and sign in again."               |
| `stripe`    | none                                                                                                                                           | clears the login: "session expired" ([oauth_refresh.go:53-59][stripe-refresh])         |
| `aws login` | none in the release; a fix with a file lock is open ([aws-cli#11083](https://github.com/aws/aws-cli/pull/11083))                               | –                                                                                      |
| `claude`    | "only one process refreshes the token at a time" ([docs](https://code.claude.com/docs/en/troubleshoot-install#not-logged-in-or-token-expired)) | –                                                                                      |

Whether a lock is needed depends on the server:

- GitHub: "Once you use a refresh token, that refresh token and the old user access token will no longer work" ([docs](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)).
- Microsoft: "doesn't revoke old refresh tokens when used to fetch new access tokens" ([docs](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens)). That is why a write lock is enough for `az` (**inference**).

### The `gh` design, the most complete one

All in [refreshable.go][gh-refresh]:

1. Take an in-process mutex, then the file lock. The lock is in the state directory because the config directory may be read-only.
2. Re-read the credential under the lock. If a peer refreshed it, use that.
3. Check that the credential store can be written **before** spending the refresh token.
4. Ignore SIGINT, SIGTERM and SIGHUP from the exchange until the new token is saved: "Ignoring interrupts until a token refresh finishes, so the stored credential is not lost."
5. If the lock times out and the token is valid for more than 2 minutes, use it as it is.
6. `login` and `logout` take the same lock.

The manual tells callers: "scripts and tools should not kill commands that may refresh them … after a short timeout; interrupting a refresh can lose the credential and require logging in again" ([gh auth login](https://cli.github.com/manual/gh_auth_login)).

### Bug reports

- **Race:** [workers-sdk#15089](https://github.com/cloudflare/workers-sdk/issues/15089). Two exchanges 1.3 s apart, from two deploys, killed the login at the next expiry. The commenter had ten Wrangler versions sharing one file, so a lock helps only once every version takes it.
- **Why Wrangler has no lock:** [workers-sdk#16874](https://github.com/cloudflare/workers-sdk/pull/16874) removed the unnecessary second refresh instead, relying on Cloudflare returning the same replacement to near-simultaneous requests. It says a lock "provides broader serialization guarantees".
- **Race:** [claude-code#103325](https://github.com/anthropics/claude-code/issues/103325) and [#88583](https://github.com/anthropics/claude-code/issues/88583), both open. The loser of the race cleared the winner's stored token.
- **Killed in the middle:** [codex#62688](https://github.com/openai/codex/issues/62688), open, with a script that reproduces it. The app server exits 18 to 24 ms after EOF or SIGTERM with a refresh in flight, and the next start gets `refresh_token_reused`.
- **Race:** [codex#10332](https://github.com/openai/codex/issues/10332), closed; [codex#48507](https://github.com/openai/codex/issues/48507), open, for MCP logins.
- **Torn file:** [aws-cli#9632](https://github.com/aws/aws-cli/issues/9632), open. Parallel writes left invalid JSON in a cache file.

## 6. Non-standard device flows

### Facebook against RFC 8628

Source: [Facebook Login for Devices](https://developers.facebook.com/docs/facebook-login/for-devices), updated 2026-06-30.

|                | RFC 8628                                    | Facebook                                                                                                               |
| -------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Start          | `client_id`, space-separated `scope`        | `POST graph.facebook.com/<version>/device/login` with `access_token=<app id>\|<client token>`, comma-separated `scope` |
| Handle         | `device_code`                               | `code`                                                                                                                 |
| Prefilled link | `verification_uri_complete` in the response | not in the response; the docs give `https://www.facebook.com/device?user_code=<USER_CODE>`                             |
| Poll           | token endpoint with `grant_type`            | `POST /<version>/device/login_status` with `access_token` and `code`; no `grant_type`                                  |
| Pending        | `authorization_pending`                     | Graph error, subcode 1349174                                                                                           |
| Too fast       | `slow_down`, then +5 s                      | subcode 1349172; the message asks for at least 5 seconds between polls                                                 |
| Expired        | `expired_token`                             | subcode 1349152                                                                                                        |
| Denied         | `access_denied`                             | not documented                                                                                                         |
| Result         | access token, optional refresh token        | `access_token` and `expires_in` 5183996 (60 days), **no refresh token**; the person signs in again                     |

The app needs "Login from Devices" switched on. Scopes must be approved in Login Review.

### Others

- **Codex:** its own endpoints. Pending is signalled by HTTP 403 or 404, and success returns an authorization code, not a token ([device_code_auth.rs:68-134][codex-device]).
- **Netlify:** a ticket API.
- **Google:** RFC 8628 with a renamed field and a client secret (section 3).

**Inference:** what these share is small. A start gives a URL, perhaps a code, an expiry and a private handle; a check gives pending, slow down, denied, expired or done.

## Points where the facts meet the aclx contract (all inference)

- One Envelope at the end and an empty stderr mean a blocking login cannot hand over its URL. The patterns of `gh`, `vercel`, `wrangler`, `aws` and `codex` all rely on printing early.
- The split fits `next`: the first call is a success whose work goes on elsewhere. Stripe, Supabase and Netlify each invented a field for exactly this (`next_step`, `next_command`, `check_command`).
- `next.argv` ends up in agent transcripts. The device code should therefore stay in a local file, as Stripe does; RFC 8628 §3.3 points the same way.
- A paste-back flow does not fit `next` as it stands: the second command needs a value that only the person has. Supabase and Firebase use a placeholder.
- The completing call can wait (Stripe) or check once (Netlify). With waiting, `--timeout` must leave the pending state intact, as Stripe does.
- The 500 ms grace period is shorter than a token exchange can take. `gh` chose to ignore the signals; no source shows a shorter safe way.

## Not verified

- **`gcloud` and `claude` source.** Both rest on docs only. In particular, I could not check how either refreshes, or what `gcloud` does with no TTY.
- **Exit codes and output were read from code**, not observed. The `wrangler login` exit code of 0 with an environment token is the least certain.
- **Stripe's `login` with `STRIPE_API_KEY` set:** I found no check in the code I read, which does not prove there is none.
- **A detached loopback listener:** none in the CLIs checked. That is not a survey of all CLIs.
- **Facebook on denial:** the docs do not say what the poll returns.
- **How often agents fail at sign-in:** only Supabase gives a share. The rest is single issues.
- **RFC 10027 in practice:** I found no CLI that mentions it.

## Pinned commits

| Repository              | Commit     | Date       |
| ----------------------- | ---------- | ---------- |
| cli/cli                 | `0c8853fe` | 2026-12-23 |
| stripe/stripe-cli       | `9d968107` | 2026-12-23 |
| vercel/vercel           | `11718264` | 2026-12-15 |
| cloudflare/workers-sdk  | `f6b0459f` | 2026-12-23 |
| supabase/cli            | `b42c8917` | 2026-12-23 |
| netlify/cli             | `34fe1e88` | 2026-12-21 |
| firebase/firebase-tools | `5ec8c693` | 2026-12-23 |
| openai/codex            | `f8cc658d` | 2026-12-25 |
| aws/aws-cli             | `2c1e1189` | 2026-12-25 |
| Azure/azure-cli         | `c5ba71e8` | 2026-12-24 |
| docker/cli              | `dbc4b823` | 2026-12-25 |

More source for the overview table: [`gh` flow.go:83-100][gh-flow], [`vercel` future.ts:350-364][vercel-future], [`wrangler` callback-server.ts:133][wr-callback] and [device-flow.ts:20-44][wr-device], [`aws` sso/utils.py:258-324][aws-sso], [`az` identity.py:174-189][az-identity], [`netlify` base-command.ts:567-610][netlify-base], [`vercel` refresh-lock.ts][vercel-lock], [MSAL token_cache.py][msal-cache].

[docker-login]: https://github.com/docker/cli/blob/dbc4b82373b975707b93ea7e9de01cbfd81d606c/cli/command/registry/login.go#L132-L239
[docker-warning]: https://github.com/docker/cli/blob/dbc4b82373b975707b93ea7e9de01cbfd81d606c/cli/command/registry/warning.go
[docker-manager]: https://github.com/docker/cli/blob/dbc4b82373b975707b93ea7e9de01cbfd81d606c/internal/oauth/manager/manager.go
[stripe-login]: https://github.com/stripe/stripe-cli/blob/9d968107d5076530d2c7d50587b96f657323e29a/pkg/cmd/login.go#L79-L98
[stripe-helpers]: https://github.com/stripe/stripe-cli/blob/9d968107d5076530d2c7d50587b96f657323e29a/pkg/cmd/login_helpers.go#L5-L17
[stripe-pending]: https://github.com/stripe/stripe-cli/blob/9d968107d5076530d2c7d50587b96f657323e29a/pkg/login/oauth_pending.go#L48-L89
[stripe-poll]: https://github.com/stripe/stripe-cli/blob/9d968107d5076530d2c7d50587b96f657323e29a/pkg/login/login.go#L244-L330
[stripe-refresh]: https://github.com/stripe/stripe-cli/blob/9d968107d5076530d2c7d50587b96f657323e29a/pkg/login/oauth_refresh.go#L22-L60
[stripe-profile]: https://github.com/stripe/stripe-cli/blob/9d968107d5076530d2c7d50587b96f657323e29a/pkg/config/profile.go#L445-L465
[stripe-root]: https://github.com/stripe/stripe-cli/blob/9d968107d5076530d2c7d50587b96f657323e29a/pkg/cmd/root.go#L359
[stripe-logout]: https://github.com/stripe/stripe-cli/blob/9d968107d5076530d2c7d50587b96f657323e29a/pkg/logout/logout.go
[netlify-request]: https://github.com/netlify/cli/blob/34fe1e88e763ebfd2e7b879b029e3af53014db45/src/commands/login/login-request.ts#L21-L25
[netlify-check]: https://github.com/netlify/cli/blob/34fe1e88e763ebfd2e7b879b029e3af53014db45/src/commands/login/login-check.ts#L22-L57
[netlify-token]: https://github.com/netlify/cli/blob/34fe1e88e763ebfd2e7b879b029e3af53014db45/src/utils/command-helpers.ts#L139-L154
[netlify-base]: https://github.com/netlify/cli/blob/34fe1e88e763ebfd2e7b879b029e3af53014db45/src/commands/base-command.ts#L567-L610
[supabase-login]: https://github.com/supabase/cli/blob/b42c8917509717ebfa434c47cdb520ad511d306b/apps/cli/src/commands/login/login.handler.ts#L116-L150
[supabase-relay]: https://github.com/supabase/cli/blob/b42c8917509717ebfa434c47cdb520ad511d306b/apps/cli/src/command-internal/relay-login.ts#L13-L14
[firebase-login]: https://github.com/firebase/firebase-tools/blob/5ec8c693bb236abd77891a30ef0197343b74c400/src/commands/login.ts#L30-L95
[gh-login]: https://github.com/cli/cli/blob/0c8853fe5d5b5ec65e967daaf026b1f8ea130771/pkg/cmd/auth/login/login.go#L240-L244
[gh-flow]: https://github.com/cli/cli/blob/0c8853fe5d5b5ec65e967daaf026b1f8ea130771/internal/authflow/flow.go#L83-L125
[gh-status]: https://github.com/cli/cli/blob/0c8853fe5d5b5ec65e967daaf026b1f8ea130771/pkg/cmd/auth/status/status.go
[gh-logout]: https://github.com/cli/cli/blob/0c8853fe5d5b5ec65e967daaf026b1f8ea130771/pkg/cmd/auth/logout/logout.go#L53-L83
[gh-refresh]: https://github.com/cli/cli/blob/0c8853fe5d5b5ec65e967daaf026b1f8ea130771/internal/config/refreshable.go#L505-L640
[vercel-reject]: https://github.com/vercel/vercel/blob/1171826449869b98c484b5932583f70cace3f924/internals/cli-core/src/util/login/reject-passed-token.ts
[vercel-future]: https://github.com/vercel/vercel/blob/1171826449869b98c484b5932583f70cace3f924/internals/cli-core/src/commands/login/future.ts#L292-L364
[vercel-lock]: https://github.com/vercel/vercel/blob/1171826449869b98c484b5932583f70cace3f924/internals/cli-core/src/util/login/refresh-lock.ts#L15-L105
[wr-flow]: https://github.com/cloudflare/workers-sdk/blob/f6b0459f8873115869248c14c3f6e3ddee627322/packages/workers-auth/src/flow.ts#L243-L391
[wr-callback]: https://github.com/cloudflare/workers-sdk/blob/f6b0459f8873115869248c14c3f6e3ddee627322/packages/workers-auth/src/callback-server.ts#L130-L133
[wr-device]: https://github.com/cloudflare/workers-sdk/blob/f6b0459f8873115869248c14c3f6e3ddee627322/packages/workers-auth/src/device-flow.ts#L20-L44
[aws-login-utils]: https://github.com/aws/aws-cli/blob/2c1e118978d07f4fa9ac5306cad9f29c907df6f3/awscli/customizations/login/utils.py#L42-L43
[aws-sso]: https://github.com/aws/aws-cli/blob/2c1e118978d07f4fa9ac5306cad9f29c907df6f3/awscli/customizations/sso/utils.py#L258-L324
[az-identity]: https://github.com/Azure/azure-cli/blob/c5ba71e8ca0ca9c8c6365582a9902ac2658daa0c/src/azure-cli-core/azure/cli/core/auth/identity.py#L174-L189
[codex-login]: https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/cli/src/login.rs#L399-L420
[codex-device]: https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/login/src/device_code_auth.rs#L68-L134
[codex-commit]: https://github.com/openai/codex/blob/f8cc658d4616a071489aa0d2d67a04b57cb20412/codex-rs/login/src/auth/storage_commit.rs#L1-L3
[msal-cache]: https://github.com/AzureAD/microsoft-authentication-extensions-for-python/blob/1c822e07c803c1e502f1eafe21297319e7a7c898/msal_extensions/token_cache.py
