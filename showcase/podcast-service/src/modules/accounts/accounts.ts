export interface StartingShow {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly followerCount: number;
  readonly createdAt: string;
}

/** An Episode, a Draft when `showId` is null. Audio given as `processing` takes the processing time from the start on. */
export interface StartingEpisode {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly showId: string | null;
  readonly hasCover: boolean;
  readonly audio: Uint8Array;
  readonly audioStatus: "processing" | "ready";
  readonly createdAt: string;
}

/** One account. Without an `id` or a `name` it gets one from its place in the list, such as `account_1` and `Account 1`. */
export interface StartingAccount {
  readonly id?: string;
  readonly name?: string;
  readonly token: string;
  readonly senderEmailVerified: boolean;
  readonly shows: readonly StartingShow[];
  readonly episodes: readonly StartingEpisode[];
}

/** Sorts starting data as the lists give it; items created at the same time keep their order. */
export function oldestFirst<T extends { readonly createdAt: string }>(
  given: readonly T[],
): readonly T[] {
  return given.toSorted((one, other) => Date.parse(one.createdAt) - Date.parse(other.createdAt));
}
