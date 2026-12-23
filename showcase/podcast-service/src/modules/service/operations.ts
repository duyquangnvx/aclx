import type { StartingAccount } from "../accounts/accounts.ts";
import { announcementOperations } from "../announcements/operations.ts";
import type { Operation } from "../http/operation.ts";
import { showOperations } from "../shows/operations.ts";
import { createShowStore } from "../shows/store.ts";

export function createOperations(accounts: readonly StartingAccount[]) {
  const shows = createShowStore(accounts);
  return {
    ...announcementOperations(accounts, shows),
    ...showOperations(shows),
  } satisfies Record<string, Operation>;
}

export type OperationName = keyof ReturnType<typeof createOperations>;
