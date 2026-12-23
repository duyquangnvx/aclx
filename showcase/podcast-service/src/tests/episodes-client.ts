import { z } from "zod";

import type { PodcastService, StartingEpisode } from "../index.ts";
import { ANA } from "./client.ts";

const episodeSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  status: z.enum(["draft", "published"]),
  showId: z.string().nullable(),
  hasCover: z.boolean(),
  audioStatus: z.enum(["processing", "ready"]),
  createdAt: z.iso.datetime(),
});

const episodePageSchema = z.strictObject({
  items: z.array(episodeSchema),
  nextCursor: z.string().nullable(),
});

export type EpisodeReply = z.infer<typeof episodeSchema>;

export const FERRY = { title: "The last ferry", description: "One night\nat the harbour" };

export const FERRY_AUDIO = Uint8Array.of(0x49, 0x44, 0x33, 0x0d, 0x0a, 0x2d, 0x2d, 0x00, 0xff);

export const FERRY_AUDIO_SHA256 =
  "41896a04e46dd00789ae639ff206fcd60ad3b69cd35223d45e6cba4cf257249d";

export function startingEpisode(
  given: Pick<StartingEpisode, "id"> & Partial<StartingEpisode>,
): StartingEpisode {
  return {
    title: "Slack water",
    description: "",
    showId: null,
    hasCover: false,
    audio: FERRY_AUDIO,
    audioStatus: "ready",
    createdAt: "2026-04-02T06:30:00.000Z",
    ...given,
  };
}

export function mp3(bytes: Uint8Array<ArrayBuffer> = FERRY_AUDIO): Blob {
  return new Blob([bytes], { type: "audio/mpeg" });
}

export function formOf(parts: Readonly<Record<string, string | Blob>>): FormData {
  const form = new FormData();
  for (const [name, part] of Object.entries(parts)) {
    if (typeof part === "string") form.append(name, part);
    else form.append(name, part, "episode.mp3");
  }
  return form;
}

export function postEpisode(
  service: PodcastService,
  body: FormData | string,
  token = ANA,
): Promise<Response> {
  return fetch(`${service.url}/episodes`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body,
  });
}

export function upload(
  service: PodcastService,
  episode: unknown = FERRY,
  audio: Blob = mp3(),
  token = ANA,
): Promise<Response> {
  return postEpisode(service, formOf({ episode: JSON.stringify(episode), audio }), token);
}

export async function episodeIn(response: Response): Promise<EpisodeReply> {
  return episodeSchema.parse(await response.json());
}

export async function episodePageIn(
  response: Response,
): Promise<z.infer<typeof episodePageSchema>> {
  return episodePageSchema.parse(await response.json());
}

function send(
  service: PodcastService,
  method: string,
  path: string,
  mediaType: string,
  body: BodyInit | null,
  token: string,
): Promise<Response> {
  return fetch(`${service.url}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": mediaType },
    body,
  });
}

export function update(
  service: PodcastService,
  id: string,
  changes: unknown,
  token = ANA,
): Promise<Response> {
  const body = JSON.stringify(changes);
  return send(service, "PATCH", `/episodes/${id}`, "application/json", body, token);
}

export const COVER = Uint8Array.of(0x89, 0x50, 0x4e, 0x47);

export function setCover(
  service: PodcastService,
  id: string,
  { bytes = COVER, mediaType = "image/png" } = {},
  token = ANA,
): Promise<Response> {
  return send(service, "PUT", `/episodes/${id}/cover`, mediaType, bytes, token);
}

export function remove(service: PodcastService, id: string, token = ANA): Promise<Response> {
  return fetch(`${service.url}/episodes/${id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });
}
