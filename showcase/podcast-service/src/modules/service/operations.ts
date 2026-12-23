import type { StartingAccount } from "../accounts/accounts.ts";
import { episodeOperations } from "../episodes/operations.ts";
import { createEpisodeStore } from "../episodes/store.ts";
import type { Operation } from "../http/operation.ts";
import { showOperations } from "../shows/operations.ts";
import { createShowStore } from "../shows/store.ts";

export function createOperations(accounts: readonly StartingAccount[], processingMs: number) {
  const shows = createShowStore(accounts);
  const episodes = createEpisodeStore(accounts, processingMs);
  return {
    ...showOperations(shows),
    ...episodeOperations(episodes, shows),
  } satisfies Record<string, Operation>;
}

export type OperationName = keyof ReturnType<typeof createOperations>;
