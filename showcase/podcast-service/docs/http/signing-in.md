# Signing in

The service is an OAuth 2.0 authorization server for its own accounts. A program asks for a sign-in, a person approves it, and the program gets an access token for the operations in this folder and a refresh token to renew it. An account's fixed token works as well and needs none of this.

## Metadata

`GET /.well-known/oauth-authorization-server`

Answers 200 with the metadata of [RFC 8414](https://www.rfc-editor.org/rfc/rfc8414.html): the `issuer`, which is the address you asked, and the address of each endpoint below.

## Requests

Send parameters as `application/x-www-form-urlencoded`. A program is a public client: it names itself with any `client_id`, needs no registration of its own and has no secret. What was given to one `client_id` is refused to another. An empty parameter counts as left out, an unknown one is ignored, and none may come twice.

The only scope is `shows`. Every sign-in has it, whatever `scope` asks for, and it covers the account's Shows and Episodes.

An error is a 400 with an `error` for a program and an `error_description` for a person. Every endpoint can answer `invalid_request` when a parameter is missing or not valid, and a [429 or 503](README.md#errors) as any operation can.

## With a device code

[RFC 8628](https://www.rfc-editor.org/rfc/rfc8628.html) describes this flow. The person can approve on another device.

`POST /device_authorization` with `client_id` answers 200:

```json
{
  "device_code": "Jx0c…",
  "user_code": "WDJB-MJHT",
  "verification_uri": "http://127.0.0.1:50000/device",
  "verification_uri_complete": "http://127.0.0.1:50000/device?user_code=WDJB-MJHT",
  "expires_in": 600,
  "interval": 5
}
```

Show the person the link and the `user_code`. Then send `POST /token` with `grant_type` set to `urn:ietf:params:oauth:grant-type:device_code`, the `device_code` and the `client_id`, and repeat it no sooner than `interval` seconds after each answer. It answers with [tokens](#tokens) or an error:

| `error`                 | When                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------- |
| `authorization_pending` | The person has not answered; ask again                                                 |
| `slow_down`             | The same, but you asked too early; add 5 seconds to the interval, for good             |
| `access_denied`         | The person denied the sign-in                                                          |
| `expired_token`         | The code has expired                                                                   |
| `invalid_grant`         | The code is unknown, was given to another `client_id`, or has already given its tokens |

## In the browser

This is the authorization code flow with [PKCE](https://www.rfc-editor.org/rfc/rfc7636.html) and a redirect to a loopback address ([RFC 8252](https://www.rfc-editor.org/rfc/rfc8252.html)). The person approves on the machine that runs the program.

Open `/authorize` in the browser with these query parameters:

| Parameter               | Value                                                    |
| ----------------------- | -------------------------------------------------------- |
| `response_type`         | `code`                                                   |
| `client_id`             | The name of the program                                  |
| `redirect_uri`          | `http://127.0.0.1:<port>/callback/<host>`, with any port |
| `code_challenge`        | The SHA-256 digest of the verifier, in base64url         |
| `code_challenge_method` | `S256`                                                   |
| `state`                 | Any text, which comes back unchanged; optional           |

The service has registered one `redirect_uri` for all programs. `<host>` in it is the host and port of the `issuer`, such as `http://127.0.0.1:50123/callback/127.0.0.1:50000` for the issuer `http://127.0.0.1:50000`. Only the port of the program is free, and every other difference is refused, a slash at the end included.

The browser comes back to the `redirect_uri` with a `code`, or with an `error` such as `access_denied`. Both come with the `state`, and with the `iss` of [RFC 9207](https://www.rfc-editor.org/rfc/rfc9207.html), which has to equal the `issuer`. When the `redirect_uri` or the `client_id` itself is wrong, the browser stays on a page that says so.

Then send `POST /token` with `grant_type` set to `authorization_code`, and the `code`, `redirect_uri`, `code_verifier` and `client_id`. It answers with [tokens](#tokens), or with `invalid_grant` when the code has expired or something does not match. A code works once: when it comes again, the tokens it gave stop working too.

## Tokens

```json
{
  "access_token": "q1Zs…",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "W8ub…",
  "scope": "shows"
}
```

`expires_in` is in seconds. An operation answers 401 with `WWW-Authenticate: Bearer error="invalid_token"` to a token that has expired or been revoked.

To renew, send `POST /token` with `grant_type` set to `refresh_token`, the `refresh_token` and the `client_id`. The answer has a new access token and a new refresh token, and the old refresh token is used up. A refresh token that comes a second time answers `invalid_grant` and ends the sign-in with all its tokens.

## Sign out

`POST /revoke` with the `token` and the `client_id` ([RFC 7009](https://www.rfc-editor.org/rfc/rfc7009.html)). The access token and the refresh token both end the whole sign-in. Answers 200, also for a token that has already ended or never existed, and `invalid_grant` for a token of another `client_id`.
