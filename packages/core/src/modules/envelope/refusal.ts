import type { DeclarableCode, Details, SuggestedCommand } from "./catalog.ts";

/** Why the framework cannot give a Run what it needs, as an Error code; the `outcome` depends on when the Run ends. `command` is what a person has to run, and is left out where a person is not the next step. */
export type Refusal = {
  readonly [C in DeclarableCode]: {
    readonly code: C;
    readonly message: string;
    readonly details: Details<C>;
    readonly command?: SuggestedCommand;
  };
}[DeclarableCode];

/** What a function that the framework hands to the app rejects with. */
export class Refused extends Error {
  readonly refusal: Refusal;

  constructor(refusal: Refusal) {
    super(refusal.message);
    this.refusal = refusal;
  }
}

/** The Refusal behind an error the app threw, which may be that of the framework itself or one that wraps it in its `cause` or in the `errors` of an AggregateError; null when there is none. */
export function refusalIn(thrown: unknown): Refusal | null {
  const chain = new Set<unknown>([thrown]);
  for (const error of chain) {
    if (error instanceof Refused) return error.refusal;
    if (error instanceof Error) chain.add(error.cause);
    if (error instanceof AggregateError) for (const each of error.errors) chain.add(each);
  }
  return null;
}
