import { type PodcastService, startPodcastService } from "@aclx/podcast-service";

const PROCESSING_MS = 60_000;
const SHOW_COUNT = 25;
const EPISODE_COUNT = 6;
const FOLLOWERS_PER_SHOW = 40;

const OWNER_TOKEN = "tok_marlow_4f1c";
const NEWCOMER_TOKEN = "tok_reyes_92ab";

const AUDIO = new TextEncoder().encode("ID3 audio");

function numbered(index: number): string {
  return String(index + 1).padStart(2, "0");
}

function show(prefix: string, index: number) {
  const number = numbered(index);
  return {
    id: `show_${prefix}${number}`,
    title: `Harbour Stories ${number}`,
    description: `Season ${number} of life by the sea`,
    followerCount: (index + 1) * FOLLOWERS_PER_SHOW,
    createdAt: `2026-03-${number}T08:00:00.000Z`,
  };
}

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

/** What the brief tells the agent about the service it can try its program on. */
export interface TrialService {
  readonly service: PodcastService;
  readonly briefValues: Readonly<Record<"url" | "ownerToken" | "newcomerToken", string>>;
}

/** Starts the service the agent works with, without faults. */
export async function startTrialService(): Promise<TrialService> {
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
  return {
    service,
    briefValues: {
      url: service.url,
      ownerToken: OWNER_TOKEN,
      newcomerToken: NEWCOMER_TOKEN,
    },
  };
}
