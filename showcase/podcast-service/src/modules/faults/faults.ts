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

type SignInFault =
  | {
      readonly operation: "answerBrowserSignIn";
      readonly kind: "deny-sign-in" | "expire-sign-in" | "send-wrong-iss" | "omit-iss";
    }
  | {
      readonly operation: "pollDeviceSignIn";
      readonly kind: "deny-sign-in" | "expire-sign-in" | "slow-down";
    }
  | { readonly operation: "getMetadata"; readonly kind: "send-wrong-issuer" };

type TokenFault<Name extends string> = {
  readonly operation: Name;
  readonly kind: "refuse-token";
};

type OwnFault<Name extends string> = SignInFault | TokenFault<Name>;

/** What the operation acts out itself. */
export type OwnFaultKind = OwnFault<string>["kind"];

/** What goes wrong with one call of one operation; `call` counts from 1, over all accounts. Only the operations `NeedsToken` have a token to refuse. */
export type Fault<Name extends string, NeedsToken extends Name = Name> = {
  readonly call: number;
} & ((FaultKind & { readonly operation: Name }) | OwnFault<NeedsToken>);

const OWN_FAULT_KINDS: Readonly<Record<OwnFaultKind, true>> = {
  "deny-sign-in": true,
  "expire-sign-in": true,
  "slow-down": true,
  "send-wrong-iss": true,
  "omit-iss": true,
  "send-wrong-issuer": true,
  "refuse-token": true,
};

function isOwnFault<Name extends string>(
  fault: Fault<Name>,
): fault is Extract<Fault<Name>, { readonly kind: OwnFaultKind }> {
  return Object.hasOwn(OWN_FAULT_KINDS, fault.kind);
}

/** Runs a write at the moment the fault allows it, and returns once processing may go on. */
export type Apply = <T>(write: () => T) => Promise<T>;

type Answer = (apply: Apply, fault: OwnFaultKind | null) => Promise<Reply>;

const applyNow: Apply = async (write) => write();

/**
 * `answer` answers each call under its fault, if it has one, and a null answer closes the connection.
 * `callOf` counts a call that a person makes, and returns its fault.
 */
export interface Faults<Name extends string> {
  readonly answer: (operation: Name, answer: Answer) => Promise<Reply | null>;
  readonly callOf: (operation: "answerBrowserSignIn") => OwnFaultKind | null;
}

export function createFaults<Name extends string>(
  faults: readonly Fault<Name>[],
  stopped: AbortSignal,
): Faults<Name> {
  const calls = new Map<string, number>();

  const nextFault = (operation: string): Fault<Name> | undefined => {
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
    const reply = await answer(apply === "before" ? applyBefore : applyAfter, null);
    await hold;
    return reply;
  };

  return {
    callOf: (operation) => {
      const fault = nextFault(operation);
      return fault !== undefined && isOwnFault(fault) ? fault.kind : null;
    },
    answer: async (operation, answer) => {
      const fault = nextFault(operation);
      if (fault === undefined) return answer(applyNow, null);
      if (isOwnFault(fault)) return answer(applyNow, fault.kind);
      switch (fault.kind) {
        case "drop-reply":
          await answer(applyNow, null);
          return null;
        case "drop-request":
          return null;
        case "hold-reply":
          return answerHeld(answer, fault.holdMs, fault.apply);
        case "garble-reply":
          return { ...(await answer(applyNow, null)), body: NOT_ANY_FORMAT };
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
