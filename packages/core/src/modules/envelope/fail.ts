import { z } from "zod";

import {
  type DeclarableCode,
  type Details,
  isDeclarableCode,
  type Outcome,
  type RecoveryStrategy,
  takesDetails,
} from "./catalog.ts";
import type { Suggestion } from "./suggestion.ts";

export type HandlerOutcome = Exclude<Outcome, "not_started">;

const FAILED: unique symbol = Symbol("aclx.failed");

type FailOptions<
  O extends HandlerOutcome,
  S extends RecoveryStrategy | undefined,
  G extends Suggestion | undefined,
> = {
  readonly message?: string;
  readonly outcome?: O;
  readonly strategy?: S;
  readonly command?: G;
};

/** An Expected failure a handler returns; build it with `fail`. */
export interface Failed<
  C extends DeclarableCode = DeclarableCode,
  O extends HandlerOutcome = HandlerOutcome,
  S extends RecoveryStrategy | undefined = RecoveryStrategy | undefined,
  G extends Suggestion | undefined = Suggestion | undefined,
> {
  readonly [FAILED]: true;
  readonly code: C;
  readonly details: Details<C>;
  readonly message: string | undefined;
  readonly outcome: O;
  readonly strategy: S;
  readonly command: G;
}

/** A Framework flag whose value only a handler can judge. */
export type JudgedFlag = "cursor";

/** One problem with the input that a handler or a plan found: the path to the field, or the flag, and what is wrong with it. */
export type HandlerIssue<K extends string = string, F extends JudgedFlag = JudgedFlag> =
  | {
      readonly path: readonly [K, ...(string | number)[]];
      readonly flag?: undefined;
      readonly message: string;
    }
  | { readonly flag: F; readonly path?: undefined; readonly message: string };

type Issues<K extends string, F extends JudgedFlag> = readonly [
  HandlerIssue<K, F>,
  ...HandlerIssue<K, F>[],
];

/** The failure of `fail("INVALID_INPUT", { issues })`, about the input fields `K` and the flags `F`. */
export interface InvalidInput<K extends string, F extends JudgedFlag = never> {
  readonly [FAILED]: true;
  readonly code: "INVALID_INPUT";
  readonly issues: Issues<K, F>;
}

export type AnyInvalidInput = InvalidInput<string, JudgedFlag>;

/** Whatever `fail` returns. */
export type ReturnedFailure = Failed | AnyInvalidInput;

type IssuesOnly<L> = { readonly issues: L } & {
  readonly [K in keyof FailOptions<HandlerOutcome, undefined, undefined>]?: undefined;
};

const ABSENT = z.undefined().optional();

const ISSUE = z.union([
  z.strictObject({
    path: z.tuple([z.string()], z.union([z.string(), z.number()])),
    flag: ABSENT,
    message: z.string(),
  }),
  z.strictObject({ flag: z.literal("cursor"), path: ABSENT, message: z.string() }),
]);

const ISSUES_ONLY = z.strictObject({
  issues: z.tuple([ISSUE], ISSUE),
  message: ABSENT,
  outcome: ABSENT,
  strategy: ABSENT,
  command: ABSENT,
});

function invalidInput(input: unknown): AnyInvalidInput {
  const parsed = ISSUES_ONLY.safeParse(input);
  if (parsed.success) {
    return { [FAILED]: true, code: "INVALID_INPUT", issues: parsed.data.issues };
  }
  throw new TypeError(
    `fail('INVALID_INPUT') expected only issues, at least one, each with a message and either a path or flag: 'cursor'\n${z.prettifyError(parsed.error)}`,
  );
}

type FailArgs<
  C extends DeclarableCode,
  O extends HandlerOutcome,
  S extends RecoveryStrategy | undefined,
  G extends Suggestion | undefined,
> =
  Details<C> extends null
    ? [options?: FailOptions<O, S, G>]
    : [detailsAndOptions: Details<C> & FailOptions<O, S, G>];

type FailInput = FailOptions<
  HandlerOutcome,
  RecoveryStrategy | undefined,
  Suggestion | undefined
> & {
  readonly [detail: string]: unknown;
};

/**
 * Reports an Expected failure: a handler or a plan returns it for one of the command's declared Error codes, with
 * the code's details beside the optional `message`, `outcome` (default `not_applied`, a plan's only one), `strategy`,
 * which replaces the derived recovery strategy, and `command`, the `next(path, input)` to suggest.
 */
export function fail<
  const C extends DeclarableCode,
  const O extends HandlerOutcome = "not_applied",
  const S extends RecoveryStrategy | undefined = undefined,
  const G extends Suggestion | undefined = undefined,
>(code: C, ...args: FailArgs<C, O, S, G>): Failed<C, NoInfer<O>, NoInfer<S>, NoInfer<G>>;
/**
 * Reports input that only the handler or the plan can judge, which every command may do without declaring it.
 * The framework writes the field's argv form, or the flag, before each message.
 */
export function fail<const K extends string = never, const F extends JudgedFlag = never>(
  code: "INVALID_INPUT",
  problem: IssuesOnly<Issues<K, F>>,
): InvalidInput<NoInfer<K>, NoInfer<F>>;
export function fail(
  code: DeclarableCode | "INVALID_INPUT",
  input: FailInput | IssuesOnly<unknown> = {},
): ReturnedFailure {
  if (code === "INVALID_INPUT") return invalidInput(input);
  if (!isDeclarableCode(code)) {
    throw new TypeError(
      `fail() expected an Error code a handler may return, got '${String(code)}'`,
    );
  }
  const { message, outcome = "not_applied", strategy, command, ...details } = input;
  return {
    [FAILED]: true,
    code,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the overload ties the rest of the argument to the code's details.
    details: (takesDetails(code) ? details : null) as Details<DeclarableCode>,
    message,
    outcome,
    strategy,
    command,
  };
}

export function isFailed(value: unknown): value is ReturnedFailure {
  return typeof value === "object" && value !== null && FAILED in value;
}
