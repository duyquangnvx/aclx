import { randomBytes } from "node:crypto";

import { oldestFirst, type StartingAccount, type StartingEpisode } from "../accounts/accounts.ts";
import type { Checked } from "../http/input.ts";
import { type Page, pageOf, type PageRequest } from "../http/page.ts";
import { problem } from "../http/reply.ts";

const ID_BYTES = 8;
const READY_AT_ONCE = 0;

type NewEpisode = Pick<StartingEpisode, "title" | "description" | "audio">;

type StoredEpisode = Omit<StartingEpisode, "audioStatus"> & {
  readonly readyAt: number;
  readonly deleted: boolean;
};

type EpisodeChanges = Partial<Pick<StartingEpisode, "title" | "description">> & {
  readonly showId?: string;
};

type EpisodeStatus = "draft" | "published";

type Episode = Omit<StartingEpisode, "audio"> & { readonly status: EpisodeStatus };

interface EpisodeFilter {
  readonly status?: EpisodeStatus | undefined;
  readonly showId?: string | undefined;
}

interface CoveredEpisode {
  readonly episode: Episode;
  readonly hadCover: boolean;
}

export interface EpisodeStore {
  readonly create: (token: string, episode: NewEpisode) => Episode;
  readonly list: (
    token: string,
    filter: EpisodeFilter,
    page: PageRequest,
  ) => Checked<Page<Episode>>;
  readonly find: (token: string, id: string) => Checked<Episode>;
  readonly audioOf: (token: string, id: string) => Checked<Uint8Array>;
  readonly update: (token: string, id: string, changes: EpisodeChanges) => Checked<Episode>;
  readonly setCover: (token: string, id: string) => Checked<CoveredEpisode>;
  readonly delete: (token: string, id: string) => Checked<Episode>;
}

function statusOf({ showId }: StoredEpisode): EpisodeStatus {
  return showId === null ? "draft" : "published";
}

function asSeen(stored: StoredEpisode): Episode {
  const { id, title, description, showId, hasCover, readyAt, createdAt } = stored;
  return {
    id,
    title,
    description,
    status: statusOf(stored),
    showId,
    hasCover,
    audioStatus: performance.now() < readyAt ? "processing" : "ready",
    createdAt,
  };
}

export function createEpisodeStore(
  accounts: readonly StartingAccount[],
  processingMs: number,
): EpisodeStore {
  const readyAtOf = (audioStatus: "processing" | "ready"): number =>
    audioStatus === "ready" ? READY_AT_ONCE : performance.now() + processingMs;

  const episodesByToken = new Map<string, readonly StoredEpisode[]>(
    accounts.map(({ token, episodes }) => [
      token,
      oldestFirst(episodes).map(({ audioStatus, ...rest }) => ({
        ...rest,
        readyAt: readyAtOf(audioStatus),
        deleted: false,
      })),
    ]),
  );
  const episodesOf = (token: string): readonly StoredEpisode[] => episodesByToken.get(token) ?? [];

  const findStored = (token: string, id: string): Checked<StoredEpisode> => {
    const stored = episodesOf(token).find((own) => own.id === id);
    if (stored?.deleted === true) {
      return { ok: false, reply: problem(410, `The Episode ${id} is deleted.`) };
    }
    if (stored !== undefined) return { ok: true, value: stored };
    const exists = [...episodesByToken.values()].flat().some((other) => other.id === id);
    return {
      ok: false,
      reply: exists
        ? problem(403, `The Episode ${id} belongs to another account.`)
        : problem(404, `No Episode has the ID ${id}.`),
    };
  };

  const replace = (token: string, changed: StoredEpisode): Episode => {
    episodesByToken.set(
      token,
      episodesOf(token).map((own) => (own.id === changed.id ? changed : own)),
    );
    return asSeen(changed);
  };

  return {
    create: (token, episode) => {
      const stored = {
        ...episode,
        id: `episode_${randomBytes(ID_BYTES).toString("hex")}`,
        showId: null,
        hasCover: false,
        readyAt: readyAtOf("processing"),
        deleted: false,
        createdAt: new Date().toISOString(),
      };
      episodesByToken.set(token, [...episodesOf(token), stored]);
      return asSeen(stored);
    },
    list: (token, { status, showId }, request) => {
      const matches = (stored: StoredEpisode): boolean =>
        !stored.deleted &&
        (status === undefined || statusOf(stored) === status) &&
        (showId === undefined || stored.showId === showId);
      const page = pageOf(episodesOf(token), matches, request);
      return page.ok
        ? { ok: true, value: { ...page.value, items: page.value.items.map(asSeen) } }
        : page;
    },
    find: (token, id) => {
      const stored = findStored(token, id);
      return stored.ok ? { ok: true, value: asSeen(stored.value) } : stored;
    },
    audioOf: (token, id) => {
      const stored = findStored(token, id);
      return stored.ok ? { ok: true, value: stored.value.audio } : stored;
    },
    update: (token, id, changes) => {
      const stored = findStored(token, id);
      if (!stored.ok) return stored;
      const { showId } = stored.value;
      if (showId !== null && changes.showId !== undefined && changes.showId !== showId) {
        const detail = `The Episode ${id} is already in the Show ${showId}.`;
        return { ok: false, reply: problem(409, detail) };
      }
      return { ok: true, value: replace(token, { ...stored.value, ...changes }) };
    },
    setCover: (token, id) => {
      const stored = findStored(token, id);
      if (!stored.ok) return stored;
      const { hasCover: hadCover } = stored.value;
      const episode = replace(token, { ...stored.value, hasCover: true });
      return { ok: true, value: { episode, hadCover } };
    },
    delete: (token, id) => {
      const stored = findStored(token, id);
      if (!stored.ok) return stored;
      return { ok: true, value: replace(token, { ...stored.value, deleted: true }) };
    },
  };
}
