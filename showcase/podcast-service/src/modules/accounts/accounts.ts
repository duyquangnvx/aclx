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

export interface StartingAccount {
  readonly token: string;
  readonly senderEmailVerified: boolean;
  readonly shows: readonly StartingShow[];
  readonly episodes: readonly StartingEpisode[];
}
