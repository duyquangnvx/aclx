import { setTimeout as delay } from "node:timers/promises";

import { problem, type Reply } from "../http/reply.ts";

type FaultKind =
  | { readonly kind: "drop-reply" }
  | { readonly kind: "drop-request" }
  | {
      readonly kind: "hold-reply";
      readonly holdMs: number;
      readonly apply: "before" | "after";
    }
  | { readonly kind: "garble-reply" }
  | { readonly kind: "limit-rate"; readonly retryAfterSeconds: number }
  | { readonly kind: "be-unavailable" };

const NOT_ANY_FORMAT = Uint8Array.of(0x00, 0xff, 0xfe, 0x00, 0xff);

/** What goes wrong with one call of one operation; `call` counts from 1, over all accounts. */
export type Fault<Name extends string> = FaultKind & {
  readonly operation: Name;
  readonly call: number;
};

/** Runs a write at the moment the fault allows it, and returns once processing may go on. */
export type Apply = <T>(write: () => T) => Promise<T>;

type Answer = (apply: Apply) => Promise<Reply>;

const applyNow: Apply = async (write) => write();

/** Answers each call under its fault, if it has one. A null answer closes the connection. */
export interface Faults<Name extends string> {
  readonly answer: (operation: Name, answer: Answer) => Promise<Reply | null>;
}

export function createFaults<Name extends string>(
  faults: readonly Fault<Name>[],
  stopped: AbortSignal,
): Faults<Name> {
  const calls = new Map<Name, number>();

  const nextFault = (operation: Name): Fault<Name> | undefined => {
    const call = (calls.get(operation) ?? 0) + 1;
    calls.set(operation, call);
    return faults.find((fault) => fault.operation === operation && fault.call === call);
  };

  const answerHeld = async (
    answer: Answer,
    holdMs: number,
    apply: "before" | "after",
  ): Promise<Reply> => {
    const hold = delay(holdMs, undefined, { signal: stopped });
    const applyBefore: Apply = async (write) => {
      const result = write();
      await hold;
      return result;
    };
    const applyAfter: Apply = async (write) => {
      await hold;
      return write();
    };
    const reply = await answer(apply === "before" ? applyBefore : applyAfter);
    await hold;
    return reply;
  };

  return {
    answer: async (operation, answer) => {
      const fault = nextFault(operation);
      switch (fault?.kind) {
        case undefined:
          return answer(applyNow);
        case "drop-reply":
          await answer(applyNow);
          return null;
        case "drop-request":
          return null;
        case "hold-reply":
          return answerHeld(answer, fault.holdMs, fault.apply);
        case "garble-reply":
          return { ...(await answer(applyNow)), body: NOT_ANY_FORMAT };
        case "limit-rate":
          return problem(429, "Too many requests. Send this one again after Retry-After.", {
            "retry-after": String(fault.retryAfterSeconds),
          });
        case "be-unavailable":
          return problem(503, "The service cannot answer now. The request was not carried out.");
      }
    },
  };
}
