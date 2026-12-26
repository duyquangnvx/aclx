# Shows

A Show is a named series that Episodes are published to. Two Shows may have the same title.

```json
{
  "id": "show_5f0c2b9e7a41d368",
  "title": "Tide Tables",
  "description": "Life by the sea",
  "followerCount": 1200,
  "createdAt": "2026-03-01T08:00:00.000Z"
}
```

`createdAt` is a UTC time in ISO 8601. What every operation shares, errors and paging included, is in the [README](README.md).

## Create a Show

`POST /shows`

```json
{ "title": "Tide Tables", "description": "Life by the sea" }
```

Both fields are required text, and `title` cannot be empty. Answers 201 with the Show. Sending the same request again creates another Show.

## List Shows

`GET /shows`

Answers 200 with a page of the account's Shows. `title` keeps the Shows with exactly that title, letter case included.

## Get a Show

`GET /shows/{id}`

Answers 200 with the Show, 403 when it belongs to another account, or 404 when no Show has the ID.

## Set the listener password

`PUT /shows/{id}/listener-password`

```json
{ "password": "high water at noon" }
```

From then on a listener has to give this password. It is text of at least 8 characters and replaces an earlier one.

Answers 200 with the Show, 403 when it belongs to another account, or 404 when no Show has the ID. No operation ever returns the password. Sending the same request again changes nothing more.
