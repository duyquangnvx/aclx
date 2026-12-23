# Announcements

An Announcement is a message sent to a Show's followers. What every operation shares, errors included, is in the [README](README.md).

## Send an Announcement

`POST /shows/{id}/announcements`

```http
POST /shows/show_5f0c2b9e7a41d368/announcements
Authorization: Bearer <token>
Content-Type: application/json
Idempotency-Key: "8e03978e-40d5-43e8-bc93-6894a57f9324"

{ "message": "Season two starts on Monday.", "test": false }
```

Both fields are required. `message` is text that cannot be empty. With `test` set to `true` the message goes to the account's owner alone, and with `false` to every follower of the Show.

Answers 201 with the Announcement's ID and the number of people it went to.

```json
{ "id": "announcement_9c41d07be2a85f36", "recipientCount": 1200 }
```

## Idempotency key

`Idempotency-Key` is an optional header that makes the request safe to repeat, as the [Idempotency-Key draft](https://www.ietf.org/archive/id/draft-ietf-httpapi-idempotency-key-header-09.txt) describes. Without it, sending the same request again sends another Announcement.

- The value is a [structured field String](https://www.rfc-editor.org/rfc/rfc9651.html#section-3.3.3): printable ASCII characters in double quotes, with `\` before a `"` or `\` inside. It cannot be empty or have parameters. The quotes are part of the header, not of the key.
- Use a new key, such as a UUID, for each new Announcement. A key belongs to the account that sent it, and it does not expire.
- When a request got no reply, repeat it unchanged with the same key.

A request whose key was sent before is answered by what became of the first one. The content is the Show, `message` and `test`.

| The first request with the key | Content | Answer                                                          |
| ------------------------------ | ------- | --------------------------------------------------------------- |
| Was carried out                | Same    | 201 with the original result; nothing is sent again             |
| Is still being processed       | Same    | 409; repeat the request unchanged later to get its result       |
| Either of these                | Other   | 422; nothing is sent, and the new content needs a new key       |
| Was refused with an error      | Any     | The key was not used, so this request is handled as a first one |

## Errors

| Status | `type`                                                         | When                                                                          |
| ------ | -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 400    | `about:blank`                                                  | A field or the `Idempotency-Key` header is not valid                          |
| 403    | `about:blank`                                                  | The Show belongs to another account                                           |
| 403    | `tag:podcast-service.example,2026:sender-email-not-verified`   | The account's owner has to verify the sender email first; a test needs it too |
| 404    | `about:blank`                                                  | No Show has the ID                                                            |
| 409    | `tag:podcast-service.example,2026:idempotency-key-in-progress` | The first request with this key is still being processed                      |
| 422    | `tag:podcast-service.example,2026:idempotency-key-reused`      | The key was sent before with other content                                    |

`type` is an identifier to compare, not an address to open.
