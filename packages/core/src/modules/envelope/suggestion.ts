const SUGGESTION: unique symbol = Symbol("aclx.next");

/** A command to run next, which a failure or a `pending` result suggests; build it with `next(path, input)`. */
export interface Suggestion {
  readonly [SUGGESTION]: true;
  readonly path: string;
  readonly input: Readonly<Record<string, unknown>>;
}

export function suggestion(path: string, input: Readonly<Record<string, unknown>>): Suggestion {
  return { [SUGGESTION]: true, path, input };
}
