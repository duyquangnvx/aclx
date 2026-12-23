import type { PodcastService, StartingAccount, StartingEpisode } from "@aclx/podcast-service";

import { ANA, TOKEN } from "./start.ts";

/** An ID3v2 tag without frames, then the header of an MPEG-1 Layer III frame. */
export const FERRY_AUDIO = new Uint8Array(
  Buffer.from("49443304000000000000fffb90000d0a00ff", "hex"),
);

export const FERRY: StartingEpisode = {
  id: "episode_ferry",
  title: "The last ferry",
  description: "One night at the harbour",
  showId: null,
  hasCover: false,
  audio: FERRY_AUDIO,
  audioStatus: "ready",
  createdAt: "2026-04-02T06:30:00.000Z",
};

/** Ana, with one Episode, and Ben, with one of his own. */
export const WITH_FERRY: readonly StartingAccount[] = [
  { ...ANA, episodes: [FERRY] },
  { ...ANA, token: "token-ben", episodes: [{ ...FERRY, id: "episode_ben" }] },
];

export async function deleteFerry(service: PodcastService): Promise<void> {
  const deleted = await fetch(`${service.url}/episodes/${FERRY.id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  if (!deleted.ok) throw new Error(`Expected the Episode to be deleted, got ${deleted.status}`);
}
