import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { z } from "zod";

import type { Attempt } from "../envelope/attempt.ts";
import { type Written, writtenSchema } from "../settings/settings.ts";
import { openStore } from "../settings/store.ts";
import { appDirs, type Surroundings } from "../workspace/dirs.ts";
import type { Clock } from "./clock.ts";
import { type Browser, browserSchema } from "./browser.ts";
import { type Device, deviceSchema } from "./device.ts";
import { ANSWER_TIMEOUT_MS, type Provider, providerSchema } from "./provider.ts";

const ENDS = [
  "denied",
  "expired",
  "unknown",
  "failed",
  "refused",
  "otherServer",
  "portTaken",
] as const;

/** How a sign-in stopped waiting without tokens: the person denied it, its time is over, the server does not know it any more, had a problem or took the link for a wrong request, an answer came from another server, or another program has the port for the answer. */
export type End = (typeof ENDS)[number];

/** A sign-in that waits for a person. `id` is its own, and the Sign-in that comes from it keeps it. `approval` holds what its method needs, secrets included. */
export type Waiting = {
  readonly id: string;
  readonly server: Written;
  readonly provider: Provider;
  readonly approval: Browser | Device;
};

/** What of an approval no output may hold, except the link where the server's page needs it. */
export function secretsOf(approval: Waiting["approval"]): readonly string[] {
  return approval.method === "browser"
    ? [approval.verifier, approval.state]
    : [approval.deviceCode];
}

type Kept = Waiting & {
  readonly intervalMs: number;
  readonly askAt: number;
  readonly code: string | null;
  readonly end: End | null;
};

const fileSchema: z.ZodType<Kept> = z.strictObject({
  id: z.string(),
  server: writtenSchema,
  provider: providerSchema,
  approval: z.union([browserSchema, deviceSchema]),
  intervalMs: z.number(),
  askAt: z.number(),
  code: z.string().nullable(),
  end: z.enum(ENDS).nullable(),
});

/** How often to ask from now on: as before, less often because the server said so, or half as often because it did not answer in time. */
export type Pace = "same" | "slower" | "backOff";

const SLOW_DOWN_MS = 5000;
const LEAST_BACK_OFF_MS = 1000;

const NEXT_INTERVAL: Readonly<Record<Pace, (intervalMs: number) => number>> = {
  same: (intervalMs) => intervalMs,
  slower: (intervalMs) => intervalMs + SLOW_DOWN_MS,
  backOff: (intervalMs) => Math.max(intervalMs, LEAST_BACK_OFF_MS) * 2,
};

const TIME_FOR_OTHER_TURNS_MS = 100;

/** A Waiting sign-in and how far it is. `code` is what the browser brought, and stays null for a device code, where only the server knows. `end` is null while it may still lead to tokens, and `dueInMs` says when the server may be asked next. */
export type Found = {
  readonly waiting: Waiting;
  readonly code: string | null;
  readonly end: End | null;
  readonly dueInMs: number;
};

/** What an answer in the browser changes: the code for the tokens, or an end without them. */
export type Brought =
  | { readonly kind: "code"; readonly code: string }
  | { readonly kind: "end"; readonly end: End };

type Asked<T> = { readonly pace: Pace; readonly end: End | null; readonly answer: T };

/**
 * The Waiting sign-in of one Profile, for whoever has the turn of that Profile. Each change reads the file again, and
 * leaves it alone when it no longer holds the Waiting sign-in with this `id`.
 *
 * - `answer`: keeps what the browser brought, and says `over` when nobody waits for that any more.
 * - `ask`: gives null without a request when the next one is not due.
 */
export interface WaitingInTurn {
  start(waiting: Omit<Waiting, "id">): Promise<Attempt<null>>;
  answer(id: string, brought: Brought): Promise<Attempt<"kept" | "over">>;
  ask<T>(id: string, request: () => Promise<Asked<T>>): Promise<Attempt<T | null>>;
  forget(): Promise<Attempt<null>>;
}

/** The Waiting sign-ins, at most one for each Profile. A problem with a file names its path. */
export interface WaitingSignIns {
  find(profile: string): Promise<Attempt<Found | null>>;
  inTurn(profile: string): WaitingInTurn;
}

/** Opens the Waiting sign-ins of a CLI without touching the disk. */
export function openWaiting(cliName: string, host: Surroundings, clock: Clock): WaitingSignIns {
  const directory = join(appDirs({ ...host, cliName }).config, "waiting-sign-ins");
  const files = openStore(directory, "a sign-in that waits", fileSchema);

  let seen = { askAt: Number.NaN, due: 0 };

  const untilDue = ({ askAt, intervalMs }: Kept): number => {
    if (seen.askAt !== askAt) {
      const longest = intervalMs + ANSWER_TIMEOUT_MS;
      seen = { askAt, due: Math.min(askAt, clock() + longest) };
    }
    return seen.due - clock();
  };

  const foundIn = (kept: Kept): Found => {
    const { id, server, provider, approval, code, end } = kept;
    const late = code === null && clock() >= approval.expiresAt;
    return {
      waiting: { id, server, provider, approval },
      code,
      end: end ?? (late ? "expired" : null),
      dueInMs: untilDue(kept),
    };
  };

  const inTurn = (profile: string): WaitingInTurn => {
    const still = async (id: string): Promise<Attempt<Kept | null>> => {
      const file = await files.read(profile);
      return file.ok && file.value?.id !== id ? { ok: true, value: null } : file;
    };
    return {
      start: async (waiting) => {
        const intervalMs = waiting.approval.method === "device" ? waiting.approval.intervalMs : 0;
        const askAt = clock() + intervalMs;
        const id = randomUUID();
        return files.write(profile, { id, ...waiting, intervalMs, askAt, code: null, end: null });
      },
      answer: async (id, brought) => {
        const file = await still(id);
        if (!file.ok) return file;
        const { value: kept } = file;
        if (kept === null || kept.end !== null) return { ok: true, value: "over" };
        if (kept.code !== null) {
          const isAgain = brought.kind === "code" && brought.code === kept.code;
          return { ok: true, value: isAgain ? "kept" : "over" };
        }
        const change = brought.kind === "code" ? { code: brought.code } : { end: brought.end };
        const written = await files.write(profile, { ...kept, ...change });
        return written.ok ? { ok: true, value: "kept" } : written;
      },
      ask: async (id, request) => {
        const file = await still(id);
        if (!file.ok) return file;
        const { value: kept } = file;
        if (kept === null) return { ok: true, value: null };
        const { end: ended, dueInMs } = foundIn(kept);
        if (ended !== null || dueInMs > 0) return { ok: true, value: null };
        const { intervalMs: before } = kept;
        const claimed = await files.write(profile, {
          ...kept,
          askAt: clock() + ANSWER_TIMEOUT_MS + before,
        });
        if (!claimed.ok) return claimed;
        const { pace, end, answer } = await request();
        const intervalMs = NEXT_INTERVAL[pace](before);
        const askAt = clock() + Math.max(intervalMs, TIME_FOR_OTHER_TURNS_MS);
        const passedOn = await files.write(profile, { ...kept, intervalMs, askAt, end });
        return passedOn.ok ? { ok: true, value: answer } : passedOn;
      },
      forget: async () => {
        const removed = await files.remove(profile);
        return removed.ok ? { ok: true, value: null } : removed;
      },
    };
  };

  return {
    find: async (profile) => {
      const file = await files.read(profile);
      if (!file.ok) return file;
      return { ok: true, value: file.value === null ? null : foundIn(file.value) };
    },
    inTurn,
  };
}
