import { judgedIssues } from "../../binding/binding.ts";
import {
  catalogError,
  defaultMessageOf,
  invalidInput,
  type SuggestedCommand,
  suggesting,
} from "../../envelope/catalog.ts";
import {
  type AnyInvalidInput,
  isFailed,
  type JudgedFlag,
  type ReturnedFailure,
} from "../../envelope/fail.ts";
import type { Suggestion } from "../../envelope/suggestion.ts";
import type { Host } from "../../host/host.ts";
import { callApp } from "./app-code.ts";
import { type FailingStage, misuseOf } from "./misuse.ts";
import { fault, type Running, type Settled, standingWith, stopped, voided } from "./settled.ts";
import { renderSuggestion } from "./suggest.ts";

function misused(running: Running, stage: FailingStage, misuse: string): Settled {
  return fault(running, stage, new TypeError(misuse));
}

function inputRefused(
  running: Running,
  stage: FailingStage,
  failed: AnyInvalidInput,
  flags: readonly JudgedFlag[],
): Settled {
  const judged = judgedIssues(running.command, failed.issues, flags, running.secrets);
  if (judged.ok) {
    const message = judged.issues.map((issue) => issue.message).join("; ");
    return (
      stopped(running, { outcome: "not_applied", message }) ?? {
        kind: "failure",
        error: invalidInput(running.path, "not_applied", judged.issues),
      }
    );
  }
  const misuse = `fail('INVALID_INPUT') expected a path into the command's input, or a flag whose value the caller gave to this call, got ${judged.misplaced}`;
  return misused(running, stage, misuse);
}

async function rendered(
  running: Running,
  suggestion: Suggestion,
): Promise<SuggestedCommand | undefined> {
  const suggested = await renderSuggestion(running, suggestion);
  if (suggested.ok) return suggested.command;
  running.report(suggested.warning);
  return undefined;
}

async function returnedFailure(
  running: Running,
  stage: FailingStage,
  failed: ReturnedFailure,
  flags: readonly JudgedFlag[],
): Promise<Settled> {
  if (failed.code === "INVALID_INPUT") return inputRefused(running, stage, failed, flags);
  const misuse = misuseOf(running.command, running.cli.deps?.errors ?? [], stage, failed);
  if (misuse !== null) return misused(running, stage, misuse);
  const { code, details, message, outcome, strategy, command } = failed;
  const decided = stopped(running, { outcome, message }) ?? {
    kind: "failure",
    error: catalogError(standingWith(running, outcome), {
      code,
      message: message ?? defaultMessageOf(code),
      details,
      strategy,
    }),
  };
  const isTheSameCall = decided.error.recovery.strategy === "retry_same_key";
  const suggested =
    command === undefined || isTheSameCall ? undefined : await rendered(running, command);
  return suggested === undefined
    ? decided
    : { ...decided, error: suggesting(decided.error, suggested) };
}

type HandlerCall = {
  readonly host: Host;
  readonly running: Running;
  readonly stage: FailingStage;
  readonly flags?: readonly JudgedFlag[];
};

/** What a handler returned, not yet parsed, or the end of its Run. */
export type Answer =
  | { readonly ok: true; readonly returned: unknown }
  | { readonly ok: false; readonly settled: Settled };

/** Calls `plan` or `run`, and settles the Run when it throws, returns a failure or leaves an Uncaught error behind. `flags` are the Framework flags whose value the caller gave to this call. Whether a cancelled Run still gets to the call is up to who makes it. */
export async function callHandler(
  { host, running, stage, flags = [] }: HandlerCall,
  handler: () => unknown,
): Promise<Answer> {
  let returned: unknown;
  try {
    returned = await callApp(host, running.cancellation, handler);
  } catch (thrown) {
    return { ok: false, settled: fault(running, stage, thrown) };
  }
  if (isFailed(returned)) {
    return { ok: false, settled: await returnedFailure(running, stage, returned, flags) };
  }
  const unsound = voided(running, stage);
  return unsound === null ? { ok: true, returned } : { ok: false, settled: unsound };
}

/** Adds the command that asks about unfinished work to a success that is written as an Envelope. */
export async function withNext(
  running: Running,
  settled: Settled,
  suggestion: Suggestion,
): Promise<Settled> {
  if (settled.kind !== "success" || !("data" in settled.result)) return settled;
  const next = await rendered(running, suggestion);
  return next === undefined ? settled : { ...settled, result: { ...settled.result, next } };
}
