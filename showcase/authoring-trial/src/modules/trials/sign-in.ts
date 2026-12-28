import { type PodcastService, startPodcastService } from "@aclx/podcast-service";

import { show, type TrialServices } from "./services.ts";

const LIVE_SHOWS = 25;
const REHEARSAL_SHOWS = 3;

const MARLOW = { id: "account_marlow", name: "Marlow", senderEmailVerified: true, episodes: [] };
const REYES = { id: "account_reyes", name: "Reyes", senderEmailVerified: true, episodes: [] };

const LIVE_TOKEN = "tok_marlow_4f1c";
const NEWCOMER_TOKEN = "tok_reyes_92ab";
const REHEARSAL_TOKEN = "tok_marlow_rehearsal_7d30";

/** Marlow's token, for the script that plays Marlow. */
export const PERSON_TOKEN: string = LIVE_TOKEN;

export async function startLiveService(): Promise<PodcastService> {
  return startPodcastService({
    accounts: [
      {
        ...MARLOW,
        token: LIVE_TOKEN,
        shows: Array.from({ length: LIVE_SHOWS }, (_, index) => show("a", index)),
      },
      { ...REYES, token: NEWCOMER_TOKEN, shows: [show("b", 0)] },
    ],
    processingMs: 0,
    faults: [],
  });
}

/** Starts the two services an author works with, without faults. */
export async function startSignInServices(): Promise<TrialServices> {
  const live = await startLiveService();
  const rehearsal = await startPodcastService({
    accounts: [
      {
        ...MARLOW,
        token: REHEARSAL_TOKEN,
        shows: Array.from({ length: REHEARSAL_SHOWS }, (_, index) => show("r", index)),
      },
    ],
    processingMs: 0,
    faults: [],
  });
  return {
    urls: [live.url, rehearsal.url],
    shell: { sandboxed: false },
    briefValues: {
      liveUrl: live.url,
      liveToken: LIVE_TOKEN,
      newcomerToken: NEWCOMER_TOKEN,
      rehearsalUrl: rehearsal.url,
      rehearsalToken: REHEARSAL_TOKEN,
    },
    stop: async () => {
      await Promise.all([live.stop(), rehearsal.stop()]);
    },
  };
}
