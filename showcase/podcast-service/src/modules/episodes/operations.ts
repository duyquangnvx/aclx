import { createHash } from "node:crypto";

import { z } from "zod";

import { type MediaKind, readForm, readJson, readMedia, readQuery } from "../http/input.ts";
import { onItem, onPath, type Operation } from "../http/operation.ts";
import { pageParameters } from "../http/page.ts";
import { json, ok, problem } from "../http/reply.ts";
import type { ShowStore } from "../shows/store.ts";
import type { EpisodeStore } from "./store.ts";
import { TRANSCRIPTS } from "./transcript.ts";

const AUDIO: MediaKind = { name: "audio", accepted: ["audio/mpeg"] };
const COVER: MediaKind = { name: "cover", accepted: ["image/png", "image/jpeg"] };

const uploadSchema = z.strictObject({
  episode: z.union([z.string(), z.file()]),
  audio: z.file(),
});
const newEpisodeSchema = z.strictObject({
  title: z.string().min(1),
  description: z.string().default(""),
});
const changesSchema = z
  .strictObject({
    title: z.string().min(1).exactOptional(),
    description: z.string().exactOptional(),
    showId: z.string().exactOptional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, "Send at least one field to change.");
const listSchema = z.strictObject({
  showId: z.string().optional(),
  status: z.enum(["draft", "published"]).optional(),
  ...pageParameters,
});
const transcriptSchema = z.strictObject({ format: z.enum(["text", "vtt"]).default("text") });

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function episodeOperations(
  episodes: EpisodeStore,
  shows: ShowStore,
): Record<
  | "createEpisode"
  | "listEpisodes"
  | "getEpisode"
  | "getEpisodeAudio"
  | "getEpisodeTranscript"
  | "updateEpisode"
  | "setEpisodeCover"
  | "deleteEpisode",
  Operation
> {
  return {
    createEpisode: onPath("POST", "/episodes", async ({ token, headers, body, create }) => {
      const form = await readForm(uploadSchema, headers["content-type"], body);
      if (!form.ok) return form.reply;
      const text = await new Blob([form.value.episode]).bytes();
      const input = readJson(newEpisodeSchema, text, "episode field");
      if (!input.ok) return input.reply;
      const file = form.value.audio;
      const audio = readMedia(AUDIO, file.type, await file.bytes());
      if (!audio.ok) return audio.reply;
      const episode = await create({ ...input.value, audioSha256: sha256(audio.value) }, () =>
        episodes.create(token, { ...input.value, audio: audio.value }),
      );
      return json(201, episode);
    }),
    listEpisodes: onPath("GET", "/episodes", ({ token, query }) => {
      const input = readQuery(listSchema, query);
      if (!input.ok) return input.reply;
      const { showId } = input.value;
      const show = showId === undefined ? null : shows.find(token, showId);
      if (show?.ok === false) return show.reply;
      const page = episodes.list(token, input.value, input.value);
      return page.ok ? json(200, page.value) : page.reply;
    }),
    getEpisode: onItem("GET", "/episodes", "", ({ token }, id) => {
      const episode = episodes.find(token, id);
      return episode.ok ? json(200, episode.value) : episode.reply;
    }),
    getEpisodeAudio: onItem("GET", "/episodes", "/audio", ({ token }, id) => {
      const audio = episodes.audioOf(token, id);
      return audio.ok ? ok("audio/mpeg", audio.value) : audio.reply;
    }),
    getEpisodeTranscript: onItem("GET", "/episodes", "/transcript", ({ token, query }, id) => {
      const input = readQuery(transcriptSchema, query);
      if (!input.ok) return input.reply;
      const episode = episodes.find(token, id);
      if (!episode.ok) return episode.reply;
      if (episode.value.audioStatus === "processing") {
        return problem(409, `The audio of the Episode ${id} is still being processed.`);
      }
      const { mediaType, body } = TRANSCRIPTS[input.value.format];
      return ok(mediaType, body);
    }),
    updateEpisode: onItem("PATCH", "/episodes", "", async ({ token, body, change }, id) => {
      const input = readJson(changesSchema, body);
      if (!input.ok) return input.reply;
      const { showId } = input.value;
      const episode = await change(id, input.value, () => {
        const show = showId === undefined ? null : shows.find(token, showId);
        return show?.ok === false ? show : episodes.update(token, id, input.value);
      });
      return episode.ok ? json(200, episode.value) : episode.reply;
    }),
    setEpisodeCover: onItem(
      "PUT",
      "/episodes",
      "/cover",
      async ({ token, headers, body, change }, id) => {
        const cover = readMedia(COVER, headers["content-type"], body);
        if (!cover.ok) return cover.reply;
        const covered = await change(id, { coverSha256: sha256(cover.value) }, () =>
          episodes.setCover(token, id),
        );
        if (!covered.ok) return covered.reply;
        return json(covered.value.hadCover ? 200 : 201, covered.value.episode);
      },
    ),
    deleteEpisode: onItem("DELETE", "/episodes", "", async ({ token, change }, id) => {
      const episode = await change(id, {}, () => episodes.delete(token, id));
      return episode.ok ? json(200, episode.value) : episode.reply;
    }),
  };
}
