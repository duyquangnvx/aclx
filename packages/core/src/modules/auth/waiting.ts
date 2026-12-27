import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { z } from "zod";

import type { Attempt } from "../envelope/attempt.ts";
import type { Host } from "../host/host.ts";
import { type Written, writtenSchema } from "../settings/settings.ts";
import { openStore } from "../settings/store.ts";
import { appDirs } from "../workspace/dirs.ts";
import { type Clock, clockOf, pause } from "./clock.ts";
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

const waitingSchema: z.ZodType<Waiting> = z.strictObject({
  id: z.string(),
  server: writtenSchema,
  provider: providerSchema,
  approval: z.union([browserSchema, deviceSchema]),
});

const turnsSchema = z.strictObject({
  intervalMs: z.number(),
  askAt: z.number(),
  taker: z.string().nullable(),
  code: z.string().nullable(),
  end: z.enum(ENDS).nullable(),
});

type Turns = z.output<typeof turnsSchema>;

/** How often to ask from now on: as before, less often because the server said so, or half as often because it did not answer in time. */
export type Pace = "same" | "slower" | "backOff";

const SLOW_DOWN_MS = 5000;
const LEAST_BACK_OFF_MS = 1000;

const NEXT_INTERVAL: Readonly<Record<Pace, (intervalMs: number) => number>> = {
  same: (intervalMs) => intervalMs,
  slower: (intervalMs) => intervalMs + SLOW_DOWN_MS,
  backOff: (intervalMs) => Math.max(intervalMs, LEAST_BACK_OFF_MS) * 2,
};

const UNASKED = { taker: null, code: null, end: null };

const LONGEST_PAUSE_MS = 1000;
const TIME_FOR_RIVALS_MS = 100;

type Found = { readonly waiting: Waiting; readonly code: string | null; readonly end: End | null };

/**
 * The sign-ins that wait, at most one for each Profile, in files that only the user can read. A problem with a file is
 * an `Attempt` that failed and names its path. `find` says how a sign-in ended, or null while it may still be approved;
 * `code` is what the browser brought when the person approved, and null until then and for a device code, where only the
 * server knows. A sign-in with a code does not expire here. `approve` keeps the first code. `start` replaces the one that waited. `inTurn` keeps to the interval of
 * the server over all processes that ask about one sign-in: it calls `ask` when the next request is due and no other
 * process sends it, and otherwise only waits for a moment and gives null, so that the caller can look at the files
 * again. It does not start `ask` once the signal is aborted, but waits for one that has started. A process that is
 * killed while it asks holds the others up for no longer than a request may take.
 */
export interface WaitingSignIns {
  find(profile: string): Promise<Attempt<Found | null>>;
  start(profile: string, waiting: Omit<Waiting, "id">): Promise<Attempt<null>>;
  approve(waiting: Waiting, code: string): Promise<Attempt<null>>;
  end(waiting: Waiting, how: End): Promise<Attempt<null>>;
  forget(profile: string): Promise<Attempt<null>>;
  inTurn<T>(
    waiting: Waiting,
    signal: AbortSignal,
    ask: () => Promise<{ readonly pace: Pace; readonly answer: T }>,
  ): Promise<Attempt<T | null>>;
}

function intervalOf({ approval }: Pick<Waiting, "approval">): number {
  return approval.method === "device" ? approval.intervalMs : 0;
}

type Surroundings = Pick<Host, "env" | "cwd" | "home" | "platform" | "now">;

/** Opens the waiting sign-ins of a CLI without touching the disk. */
export function openWaiting(
  cliName: string,
  host: Surroundings,
  clock: Clock = clockOf(host),
): WaitingSignIns {
  const { env, cwd, home, platform } = host;
  const directory = join(appDirs({ cliName, env, cwd, home, platform }).config, "waiting-sign-ins");
  const files = openStore(directory, "a sign-in that waits", waitingSchema);
  const turns = openStore(join(directory, "turns"), "when to ask about a sign-in", turnsSchema);

  let seen = { askAt: Number.NaN, due: 0 };

  const turnsOf = async (waiting: Waiting): Promise<Attempt<Turns>> => {
    const kept = await turns.read(waiting.id);
    if (!kept.ok) return kept;
    const intervalMs = intervalOf(waiting);
    return { ok: true, value: kept.value ?? { ...UNASKED, intervalMs, askAt: 0 } };
  };

  const untilDue = ({ askAt, intervalMs, taker }: Turns): number => {
    if (seen.askAt !== askAt) {
      const longest = intervalMs + (taker === null ? 0 : ANSWER_TIMEOUT_MS);
      seen = { askAt, due: Math.min(askAt, clock() + longest) };
    }
    return seen.due - clock();
  };

  const isTaken = async ({ id }: Waiting, held: Turns, signal: AbortSignal) => {
    const taker = randomUUID();
    const askAt = clock() + ANSWER_TIMEOUT_MS + held.intervalMs;
    const written = await turns.write(id, { ...held, askAt, taker });
    if (!written.ok) return written;
    await pause(TIME_FOR_RIVALS_MS, signal);
    const after = await turns.read(id);
    return after.ok ? ({ ok: true, value: after.value?.taker === taker } as const) : after;
  };

  const forget = async (profile: string): Promise<Attempt<null>> => {
    const before = await files.read(profile);
    const id = before.ok ? before.value?.id : undefined;
    const removed = id === undefined ? null : await turns.remove(id);
    if (removed?.ok === false) return removed;
    const forgotten = await files.remove(profile);
    return forgotten.ok ? { ok: true, value: null } : forgotten;
  };

  return {
    find: async (profile) => {
      const file = await files.read(profile);
      if (!file.ok) return file;
      const { value: waiting } = file;
      if (waiting === null) return { ok: true, value: null };
      const held = await turnsOf(waiting);
      if (!held.ok) return held;
      const { code, end } = held.value;
      const late = code === null && clock() >= waiting.approval.expiresAt;
      return { ok: true, value: { waiting, code, end: end ?? (late ? "expired" : null) } };
    },
    start: async (profile, signIn) => {
      const id = randomUUID();
      const intervalMs = intervalOf(signIn);
      const askAt = clock() + intervalMs;
      const forgotten = await forget(profile);
      if (!forgotten.ok) return forgotten;
      const written = await turns.write(id, { ...UNASKED, intervalMs, askAt });
      return written.ok ? files.write(profile, { id, ...signIn }) : written;
    },
    approve: async (waiting, code) => {
      const held = await turnsOf(waiting);
      if (!held.ok) return held;
      if (held.value.code !== null) return { ok: true, value: null };
      return turns.write(waiting.id, { ...held.value, code });
    },
    end: async (waiting, how) => {
      const held = await turnsOf(waiting);
      return held.ok ? turns.write(waiting.id, { ...held.value, end: how }) : held;
    },
    forget,
    inTurn: async (waiting, signal, ask) => {
      const held = await turnsOf(waiting);
      if (!held.ok) return held;
      const left = untilDue(held.value);
      if (left > 0) {
        await pause(Math.min(left, LONGEST_PAUSE_MS), signal);
        return { ok: true, value: null };
      }
      if (signal.aborted) return { ok: true, value: null };
      const taken = await isTaken(waiting, held.value, signal);
      if (!taken.ok) return taken;
      if (!taken.value) return { ok: true, value: null };
      if (signal.aborted) {
        const released = await turns.write(waiting.id, held.value);
        return released.ok ? { ok: true, value: null } : released;
      }
      const { pace, answer } = await ask();
      const intervalMs = NEXT_INTERVAL[pace](held.value.intervalMs);
      const askAt = clock() + intervalMs;
      const passedOn = await turns.write(waiting.id, {
        ...held.value,
        intervalMs,
        askAt,
        taker: null,
      });
      return passedOn.ok ? { ok: true, value: answer } : passedOn;
    },
  };
}
