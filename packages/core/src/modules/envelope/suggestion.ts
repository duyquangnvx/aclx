const SUGGESTION: unique symbol = Symbol("aclx.next");

/** A command a failure suggests running next; build it with `next(path, input)`. */
export interface Suggestion {
  readonly [SUGGESTION]: true;
  readonly path: string;
  readonly input: Readonly<Record<string, unknown>>;
}

export function suggestion(path: string, input: Readonly<Record<string, unknown>>): Suggestion {
  return { [SUGGESTION]: true, path, input };
}
