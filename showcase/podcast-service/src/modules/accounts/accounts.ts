export interface StartingShow {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly followerCount: number;
  readonly createdAt: string;
}

export interface StartingAccount {
  readonly token: string;
  readonly senderEmailVerified: boolean;
  readonly shows: readonly StartingShow[];
}
