import type { Timeout } from "../../binding/binding.ts";
import { type Details, type ErrorCode, unexpectedErrorIn } from "../../envelope/catalog.ts";
import type { Interrupt } from "../../host/host.ts";

type CauseWith<C extends ErrorCode> = {
  readonly code: C;
  readonly message: (commandPath: string) => string;
  readonly details: Details<C>;
  readonly voidsSuccess: boolean;
};

/** Why a Run was cancelled, as the failure that the caller gets for it. A success that comes after it stands, unless the cause `voidsSuccess`. */
export type Cause = CauseWith<"DEADLINE_EXCEEDED"> | CauseWith<"CANCELLED"> | CauseWith<"INTERNAL">;

export function deadlinePassed({ ms, text }: Timeout): Cause {
  return {
    code: "DEADLINE_EXCEEDED",
    message: () => `The limit of --timeout ${text} ran out`,
    details: { timeoutMs: ms },
    voidsSuccess: false,
  };
}

export function interruptedBy(signal: Interrupt): Cause {
  return {
    code: "CANCELLED",
    message: () => `${signal} interrupted the Run`,
    details: { signal },
    voidsSuccess: false,
  };
}

export const UNCAUGHT_ERROR: Cause = {
  code: "INTERNAL",
  message: unexpectedErrorIn,
  details: null,
  voidsSuccess: true,
};
