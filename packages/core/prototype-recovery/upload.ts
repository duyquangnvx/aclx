import { t } from "@aclx/core";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { defineCommand, fail } from "./contract.ts";
const fields = {
  account: z.string().min(1),
  file: t.file(),
  title: z.string().min(1).max(100),
  madeForKids: z.boolean(),
  privacy: z.enum(["private", "unlisted", "public"]).default("private"),
  thumbnail: t.image().optional(),
  playlist: z.string().min(1).optional(),
};
const video = z.strictObject({ videoId: z.string().min(1) });
export { fields as input };
export default defineCommand({
  description: "Upload a Video",
  input: fields,
  output: z.object({ id: z.string(), title: z.string() }),
  execution: { effect: "write", idempotency: "none" },
  errors: ["CONFLICT", "UNAVAILABLE"],
  recovery: {
    inputVersion: 1,
    dataVersion: 2,
    retain: ["account", "playlist"],
    inspect: ["account"],
    scope: ({ input, deps, signal }) => deps.channel(input.account, signal),
    steps: {
      video: {
        idempotency: "none",
        needs: ["file", "title", "madeForKids", "privacy"],
        evidence: z.strictObject({ ref: z.uuid() }),
        data: video,
      },
      thumbnail: { idempotency: "natural", needs: ["thumbnail"], evidence: video, data: z.null() },
      playlist: {
        idempotency: "none",
        needs: ["playlist"],
        evidence: video.extend({ playlist: z.string() }),
        data: z.null(),
      },
    },
    required: ({ input }) => [
      "video",
      ...(input.thumbnail ? ["thumbnail" as const] : []),
      ...(input.playlist ? ["playlist" as const] : []),
    ],
    async reconcile({ uncertain, deps, signal }) {
      return Promise.all(
        uncertain.map(async (item) => {
          const stepId = item.stepId;
          if (item.stepId === "video" && (await deps.verifiedVideo(item.evidence.ref, signal)))
            return { stepId, verdict: "applied" } as const;
          if (
            item.stepId === "playlist" &&
            (await deps.verifyInsertion(item.evidence.videoId, item.evidence.playlist, signal)) ===
              "final_rollback"
          )
            return { stepId, verdict: "not_applied" } as const;
          return {
            stepId,
            verdict: "inconclusive",
            cause: "insufficient_evidence",
          } as const;
        }),
      );
    },
  },
  async run({ required, step }) {
    let output: { id: string; title: string } | undefined;
    const created = await step("video", {
      prepare: () => ({ ref: randomUUID() }),
      async lookup({ deps, evidence, signal }) {
        const videoId = await deps.verifiedVideo(evidence.ref, signal);
        return videoId ? { videoId } : undefined;
      },
      async perform({ input, evidence, deps, signal }) {
        const videoId = await deps.upload(input.file.stream(), input, evidence.ref, signal);
        output = { id: videoId, title: input.title };
        return { videoId };
      },
    });
    if (created.kind !== "done") return undefined;
    const { videoId } = created.data;
    if (required("thumbnail"))
      await step("thumbnail", {
        prepare: async ({ deps, signal }) =>
          (await deps.owns(videoId, signal))
            ? { videoId }
            : fail("CONFLICT", { outcome: "not_applied" }),
        async perform({ input, deps, signal }) {
          if (!input.thumbnail) return fail("CONFLICT", { outcome: "not_applied" });
          return (await deps.thumbnail(videoId, await input.thumbnail.bytes(), signal))
            ? null
            : fail("CONFLICT", { outcome: "not_applied" });
        },
      });
    if (required("playlist"))
      await step("playlist", {
        prepare: async ({ input, deps, signal }) =>
          input.playlist && (await deps.owns(videoId, signal))
            ? { videoId, playlist: input.playlist }
            : fail("CONFLICT", { outcome: "not_applied" }),
        async perform({ evidence, deps, signal }) {
          return (await deps.insert(videoId, evidence.playlist, signal)) === "created"
            ? null
            : fail("UNAVAILABLE", { cause: "network" });
        },
      });
    return output;
  },
});
