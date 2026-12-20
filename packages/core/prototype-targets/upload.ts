import { z } from "zod";
import type { Steps } from "./contract.ts";

const video = z.strictObject({ videoId: z.string() });
const steps = {
  video: { needs: ["file"], idempotency: "none", evidence: z.null(), data: video },
  thumbnail: { needs: ["image"], idempotency: "natural", evidence: video, data: z.null() },
  playlist: { needs: ["playlist"], idempotency: "none", evidence: video, data: z.null() },
} as const;
type Input = { file: string; image?: string; playlist?: string };
type Deps = {
  upload(file: string, signal: AbortSignal): Promise<z.output<typeof video>>;
  checkVideo(id: string, signal: AbortSignal): Promise<z.output<typeof video>>;
  setThumbnail(id: string, image: string, signal: AbortSignal): Promise<null>;
  insert(id: string, list: string, signal: AbortSignal): Promise<null>;
};
export async function resumeExample({
  required,
  step,
}: Steps<Input, typeof steps, Deps>): Promise<void> {
  const created = await step("video", {
    prepare: async () => null,
    perform: ({ deps, input, signal }) => deps.upload(input.file, signal),
  });
  if (created.kind !== "done") return;
  if (required("thumbnail"))
    await step("thumbnail", {
      prepare: async ({ input, deps, signal }) =>
        input.image
          ? deps.checkVideo(created.data.videoId, signal)
          : { kind: "blocked", cause: "Missing thumbnail" },
      perform: async ({ input, deps, signal, evidence }) =>
        input.image
          ? deps.setThumbnail(evidence.videoId, input.image, signal)
          : { kind: "blocked", cause: "Missing thumbnail" },
    });
  if (required("playlist"))
    await step("playlist", {
      prepare: async ({ input, deps, signal }) =>
        input.playlist
          ? deps.checkVideo(created.data.videoId, signal)
          : { kind: "blocked", cause: "Missing Playlist" },
      perform: async ({ deps, input, evidence, signal }) =>
        input.playlist
          ? deps.insert(evidence.videoId, input.playlist, signal)
          : { kind: "blocked", cause: "Missing Playlist" },
    });
}
