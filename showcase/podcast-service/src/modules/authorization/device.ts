import { randomInt } from "node:crypto";

import type { SignInFaultKind } from "../faults/faults.ts";
import { type Granted, type Grants, secondsFromNow, secret } from "./grants.ts";

const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const HALF_CODE_LENGTH = 4;
const SLOW_DOWN_SECONDS = 5;
const TIMER_SLACK_MS = 10;

interface DeviceCodes {
  readonly deviceCode: string;
  readonly userCode: string;
}

/** What a person answered, and as which account they approved. */
export type Decision =
  | { readonly kind: "approved"; readonly account: string }
  | { readonly kind: "denied" };

type DeviceSignIn = DeviceCodes & {
  readonly clientId: string;
  readonly expiresAt: number;
  readonly intervalSeconds: number;
  readonly mayAskAt: number;
  readonly answer: Decision | { readonly kind: "none" };
};

/** `decide` returns false when no sign-in waits for an answer under the code. */
export interface DeviceSignIns {
  readonly start: (clientId: string) => DeviceCodes;
  readonly decide: (userCode: string, decision: Decision) => boolean;
  readonly poll: (deviceCode: string, clientId: string, fault: SignInFaultKind | null) => Granted;
}

const UNKNOWN = {
  ok: false,
  error: "invalid_grant",
  description: "The device code is unknown, already used or another client's.",
} as const;

const EXPIRED = {
  ok: false,
  error: "expired_token",
  description: "The device code has expired. Start a new sign-in.",
} as const;

const DENIED = {
  ok: false,
  error: "access_denied",
  description: "The person denied the sign-in.",
} as const;

const PENDING = {
  ok: false,
  error: "authorization_pending",
  description: "The person has not answered yet.",
} as const;

const TOO_EARLY = {
  ok: false,
  error: "slow_down",
  description: "Too early. Wait 5 seconds longer between requests from now on.",
} as const;

function halfCode(): string {
  return Array.from({ length: HALF_CODE_LENGTH }, () =>
    LETTERS.charAt(randomInt(LETTERS.length)),
  ).join("");
}

function lettersOf(userCode: string): string {
  return userCode.toUpperCase().replace(/[^A-Z]/gu, "");
}

function afterFault(signIn: DeviceSignIn, fault: SignInFaultKind | null): DeviceSignIn {
  if (fault === "deny-sign-in") return { ...signIn, answer: { kind: "denied" } };
  return fault === "expire-sign-in" ? { ...signIn, expiresAt: Date.now() } : signIn;
}

export function createDeviceSignIns(
  grants: Grants,
  deviceCodeSeconds: number,
  pollSeconds: number,
): DeviceSignIns {
  const signIns = new Map<string, DeviceSignIn>();

  const pollPending = (signIn: DeviceSignIn, tooEarly: boolean): Granted => {
    const intervalSeconds = signIn.intervalSeconds + (tooEarly ? SLOW_DOWN_SECONDS : 0);
    const mayAskAt = secondsFromNow(intervalSeconds);
    signIns.set(signIn.deviceCode, { ...signIn, intervalSeconds, mayAskAt });
    return tooEarly ? TOO_EARLY : PENDING;
  };

  return {
    start: (clientId) => {
      const codes = { deviceCode: secret(), userCode: `${halfCode()}-${halfCode()}` };
      signIns.set(codes.deviceCode, {
        ...codes,
        clientId,
        expiresAt: secondsFromNow(deviceCodeSeconds),
        intervalSeconds: pollSeconds,
        mayAskAt: Date.now(),
        answer: { kind: "none" },
      });
      return codes;
    },
    decide: (userCode, decision) => {
      const typed = lettersOf(userCode);
      const signIn = [...signIns.values()].find((one) => lettersOf(one.userCode) === typed);
      if (signIn?.answer.kind !== "none" || Date.now() >= signIn.expiresAt) return false;
      signIns.set(signIn.deviceCode, { ...signIn, answer: decision });
      return true;
    },
    poll: (deviceCode, clientId, fault) => {
      const known = signIns.get(deviceCode);
      if (known?.clientId !== clientId) return UNKNOWN;
      if (fault === "slow-down") return pollPending(known, true);
      const signIn = afterFault(known, fault);
      signIns.set(deviceCode, signIn);
      if (signIn.answer.kind === "denied") return DENIED;
      if (Date.now() >= signIn.expiresAt) return EXPIRED;
      if (signIn.answer.kind === "none") {
        return pollPending(signIn, Date.now() < signIn.mayAskAt - TIMER_SLACK_MS);
      }
      signIns.delete(deviceCode);
      return { ok: true, tokens: grants.open(signIn.answer.account, clientId).tokens };
    },
  };
}
