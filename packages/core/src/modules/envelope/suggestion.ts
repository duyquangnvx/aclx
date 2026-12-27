const SUGGESTION: unique symbol = Symbol("aclx.next");

/** A command to run next, which a failure or a `pending` result suggests; build it with `next(path, input)`. Only the framework names a `profile`, where it is not that of the Run. */
export interface Suggestion {
  readonly [SUGGESTION]: true;
  readonly path: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly profile?: string;
}

export function suggestion(
  path: string,
  input: Readonly<Record<string, unknown>>,
  profile?: string,
): Suggestion {
  return { [SUGGESTION]: true, path, input, ...(profile === undefined ? {} : { profile }) };
}
