import { print } from "./modules/host/host.ts";
import { startPodcastService } from "./modules/service/service.ts";

const TOKEN = "token-ana";
const PROCESSING_MS = 2000;

const { url } = await startPodcastService({
  accounts: [
    {
      id: "account_ana",
      name: "Ana",
      token: TOKEN,
      senderEmailVerified: true,
      shows: [
        {
          id: "show_tide",
          title: "Tide Tables",
          description: "Life by the sea",
          followerCount: 1200,
          createdAt: "2026-03-01T08:00:00.000Z",
        },
      ],
      episodes: [],
    },
  ],
  processingMs: PROCESSING_MS,
  faults: [],
});

print(JSON.stringify({ url, token: TOKEN }));
