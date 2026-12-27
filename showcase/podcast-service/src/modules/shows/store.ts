import { randomBytes } from "node:crypto";

import { oldestFirst, type StartingAccount, type StartingShow } from "../accounts/accounts.ts";
import { findOwn } from "../accounts/own.ts";
import type { Checked } from "../http/input.ts";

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
  readonly setListenerPassword: (token: string, id: string, password: string) => Checked<Show>;
}

export function createShowStore(accounts: readonly StartingAccount[]): ShowStore {
  const showsByToken = new Map(accounts.map(({ token, shows }) => [token, oldestFirst(shows)]));
  const listenerPasswords = new Map<string, string>();
  const showsOf = (token: string): readonly Show[] => showsByToken.get(token) ?? [];

  const find = (token: string, id: string): Checked<Show> =>
    findOwn(showsByToken, token, id, "Show");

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
    find,
    setListenerPassword: (token, id, password) => {
      const show = find(token, id);
      if (show.ok) listenerPasswords.set(id, password);
      return show;
    },
  };
}
