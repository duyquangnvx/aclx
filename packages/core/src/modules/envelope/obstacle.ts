import type { DeclarableCode, Details, SuggestedCommand } from "./catalog.ts";

type MayLast =
  | { readonly strategy?: undefined }
  | { readonly strategy: "manual"; readonly details: { readonly cause: "network" } };

/** Why the framework cannot give a Run what it needs, as an Error code; the `outcome` depends on when the Run ends. `command` is what a person has to run, and is left out where a person is not the next step. `problem` is the message without how to sign in, which the framework adds itself to an `AUTH_REQUIRED` that the app returns. */
export type Obstacle = {
  readonly [C in DeclarableCode]: {
    readonly code: C;
    readonly message: string;
    readonly details: Details<C>;
    readonly command?: SuggestedCommand;
  } & (C extends "AUTH_REQUIRED"
    ? { readonly problem: string }
    : C extends "UNAVAILABLE"
      ? MayLast
      : unknown);
}[DeclarableCode];

/** Why there is no token for a Run. */
export type SignInObstacle = Extract<
  Obstacle,
  { readonly code: "AUTH_REQUIRED" | "UNAVAILABLE" | "USER_ACTION_REQUIRED" }
>;

/** What the `token()` that the framework hands to the app rejects with. */
export class Obstructed extends Error {
  readonly obstacle: SignInObstacle;

  constructor(obstacle: SignInObstacle) {
    super(obstacle.message);
    this.obstacle = obstacle;
  }
}

/** The Obstacle behind an error the app threw, which may be that of the framework itself or one that wraps it in its `cause` or in the `errors` of an AggregateError; null when there is none. */
export function obstacleIn(thrown: unknown): SignInObstacle | null {
  const chain = new Set<unknown>([thrown]);
  for (const error of chain) {
    if (error instanceof Obstructed) return error.obstacle;
    if (error instanceof Error) chain.add(error.cause);
    if (error instanceof AggregateError) for (const each of error.errors) chain.add(each);
  }
  return null;
}
