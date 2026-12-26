import { onPath, type Operation } from "../http/operation.ts";
import { json } from "../http/reply.ts";
import type { StartingAccount } from "./accounts.ts";

export function accountOperations(
  accounts: readonly StartingAccount[],
): Record<"getAccount", Operation> {
  const ownerOf = new Map(
    accounts.map(({ token, id, name }, index) => {
      const place = String(index + 1);
      return [token, { id: id ?? `account_${place}`, name: name ?? `Account ${place}` }];
    }),
  );
  return { getAccount: onPath("GET", "/account", ({ token }) => json(200, ownerOf.get(token))) };
}
