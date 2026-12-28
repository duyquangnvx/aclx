import { startPodcastService } from "@aclx/podcast-service";

import { startGateway } from "../gateway/gateway.ts";
import { numbered, show, type TrialServices } from "./services.ts";

const PROCESSING_MS = 60_000;
const SHOW_COUNT = 25;
const EPISODE_COUNT = 6;

const OWNER_TOKEN = "tok_marlow_4f1c";
const NEWCOMER_TOKEN = "tok_reyes_92ab";

const AUDIO = new TextEncoder().encode("ID3 audio");

function episode(prefix: string, index: number, showId: string | null) {
  const number = numbered(index);
  return {
    id: `episode_${prefix}${number}`,
    title: `Tide ${number}`,
    description: `Recorded on pier ${number}`,
    showId,
    hasCover: index % 2 === 0,
    audio: AUDIO,
    audioStatus: "ready",
    createdAt: `2026-04-${number}T06:30:00.000Z`,
  } as const;
}

/** Starts the service the agent works with, without faults, and the proxy that is the only way to it. */
export async function startCommandsServices(): Promise<TrialServices> {
  const service = await startPodcastService({
    accounts: [
      {
        token: OWNER_TOKEN,
        senderEmailVerified: true,
        shows: Array.from({ length: SHOW_COUNT }, (_, index) => show("a", index)),
        episodes: [
          ...Array.from({ length: EPISODE_COUNT }, (_, index) => episode("a", index, "show_a01")),
          { ...episode("a", EPISODE_COUNT, null), audioStatus: "processing" },
        ],
      },
      {
        token: NEWCOMER_TOKEN,
        senderEmailVerified: false,
        shows: [show("b", 0)],
        episodes: [episode("b", 0, "show_b01")],
      },
    ],
    processingMs: PROCESSING_MS,
    faults: [],
  });
  const gateway = await startGateway(service.url);
  return {
    urls: [gateway.url],
    shell: { sandboxed: true, proxyPort: gateway.port, certificate: gateway.certificate },
    stop: async () => {
      await gateway.stop();
      await service.stop();
    },
    briefValues: {
      url: gateway.url,
      ownerToken: OWNER_TOKEN,
      newcomerToken: NEWCOMER_TOKEN,
    },
  };
}
