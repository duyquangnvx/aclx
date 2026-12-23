import { randomBytes } from "node:crypto";

import { oldestFirst, type StartingAccount, type StartingShow } from "../accounts/accounts.ts";
import type { Checked } from "../http/input.ts";
import { problem } from "../http/reply.ts";

const ID_BYTES = 8;

type Show = StartingShow;

type NewShow = {
  readonly title: string;
  readonly description: string;
};

export interface ShowStore {
  readonly create: (token: string, show: NewShow) => Show;
  readonly list: (token: string) => readonly Show[];
  readonly find: (token: string, id: string) => Checked<Show>;
}

export function createShowStore(accounts: readonly StartingAccount[]): ShowStore {
  const showsByToken = new Map(accounts.map(({ token, shows }) => [token, oldestFirst(shows)]));
  const showsOf = (token: string): readonly Show[] => showsByToken.get(token) ?? [];

  return {
    create: (token, { title, description }) => {
      const show = {
        id: `show_${randomBytes(ID_BYTES).toString("hex")}`,
        title,
        description,
        followerCount: 0,
        createdAt: new Date().toISOString(),
      };
      showsByToken.set(token, [...showsOf(token), show]);
      return show;
    },
    list: showsOf,
    find: (token, id) => {
      const show = showsOf(token).find((own) => own.id === id);
      if (show !== undefined) return { ok: true, value: show };
      const exists = [...showsByToken.values()].flat().some((other) => other.id === id);
      return {
        ok: false,
        reply: exists
          ? problem(403, `The Show ${id} belongs to another account.`)
          : problem(404, `No Show has the ID ${id}.`),
      };
    },
  };
}
