# Episodes

An Episode is one recording with a title. It exists from the moment its audio is uploaded, and it belongs to at most one Show. An Episode that is not in a Show yet is a Draft; adding it to a Show publishes it.

```json
{
  "id": "episode_9c41d07be2f85a36",
  "title": "The last ferry",
  "description": "One night at the harbour",
  "status": "published",
  "showId": "show_5f0c2b9e7a41d368",
  "hasCover": true,
  "audioStatus": "ready",
  "createdAt": "2026-04-02T06:30:00.000Z"
}
```

- `status` is `draft` while `showId` is `null`, and `published` once the Episode is in a Show.
- `audioStatus` is `processing` for a while after the upload and then `ready`. Only the transcript waits for it.
- `description` is text exactly as it was sent, and may be empty.
- `createdAt` is a UTC time in ISO 8601.

What every operation shares, errors and paging included, is in the [README](README.md). Every operation on `/episodes/{id}` and the paths below it can also answer:

| Status | When                                   |
| ------ | -------------------------------------- |
| 403    | The Episode belongs to another account |
| 404    | No Episode ever had the ID             |
| 410    | The Episode was deleted                |

## Upload an Episode

`POST /episodes`

The body is `multipart/form-data` with exactly two fields:

| Field     | Content                                                                                                                                   |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `episode` | A JSON object: `title`, text that is not empty, and `description`, text that may be left out. The part needs no `Content-Type` of its own |
| `audio`   | The MP3 file, as a file part: it has a `filename`, which can be anything, and `Content-Type: audio/mpeg`                                  |

```http
POST /episodes HTTP/1.1
Authorization: Bearer <token>
Content-Type: multipart/form-data; boundary=part

--part
Content-Disposition: form-data; name="episode"

{"title":"The last ferry","description":"One night at the harbour"}
--part
Content-Disposition: form-data; name="audio"; filename="ferry.mp3"
Content-Type: audio/mpeg

<the bytes of the file>
--part--
```

Answers 201 with the Episode, a Draft without a cover. Sending the same request again creates another Episode. The audio has no size limit.

| Status | When                                                                 |
| ------ | -------------------------------------------------------------------- |
| 400    | A field is missing, unknown or not valid, or the audio is empty      |
| 415    | The body is not `multipart/form-data`, or the audio not `audio/mpeg` |

## List Episodes

`GET /episodes`

Answers 200 with a page of the account's Episodes, without the deleted ones.

| Query parameter | Meaning                                   |
| --------------- | ----------------------------------------- |
| `showId`        | Keeps the Episodes of this Show           |
| `status`        | Keeps the Episodes `draft` or `published` |

With `showId`, answers 403 when the Show belongs to another account and 404 when no Show has the ID.

## Get an Episode

`GET /episodes/{id}`

Answers 200 with the Episode.

## Update an Episode

`PATCH /episodes/{id}`

```json
{ "showId": "show_5f0c2b9e7a41d368" }
```

The body holds at least one of `title`, `description` and `showId`, each as text, with a `title` that is not empty. A field left out keeps its value. Setting `showId` adds the Episode to that Show; an Episode cannot leave its Show or move to another one.

Answers 200 with the Episode. Sending the same request again changes nothing more and answers 200.

| Status | When                                                                                          |
| ------ | --------------------------------------------------------------------------------------------- |
| 403    | The Episode, or the Show that `showId` names, belongs to another account; `detail` says which |
| 404    | No Episode, or no Show, has the ID; `detail` says which                                       |
| 409    | The Episode is already in another Show                                                        |

An error means that none of the fields was changed.

## Set the cover

`PUT /episodes/{id}/cover`

The body is the image itself, with `Content-Type: image/png` or `image/jpeg`. It has no size limit.

Answers with the Episode: 201 when it had no cover, and 200 when the image replaces one. Sending the same request again is safe.

| Status | When                                     |
| ------ | ---------------------------------------- |
| 400    | The body is empty                        |
| 415    | The `Content-Type` is not one of the two |

## Download the audio

`GET /episodes/{id}/audio`

Answers 200 with the bytes that were uploaded, as `audio/mpeg`.

## Get the transcript

`GET /episodes/{id}/transcript`

| Query parameter | Meaning                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------- |
| `format`        | `text`, also when left out, for `text/plain`; `vtt` for a [WebVTT](https://www.w3.org/TR/webvtt1/) file, `text/vtt` |

Answers 200 with the transcript in UTF-8, or 409 while the audio is still `processing`. Try again once `audioStatus` is `ready`.

## Delete an Episode

`DELETE /episodes/{id}`

Answers 200 with the Episode as it was. Sending the same request again answers 410.
