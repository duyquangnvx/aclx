import { setTimeout as delay } from "node:timers/promises";

/** How long a request may take to arrive after `podyard` gave up on it. */
export const LATE_MS = 3000;

const LOOK_EVERY_MS = 200;

async function lookUntil<T>(
  end: number,
  look: () => Promise<T | undefined>,
): Promise<T | undefined> {
  const found = await look();
  if (found !== undefined || Date.now() >= end) return found;
  await delay(LOOK_EVERY_MS);
  return lookUntil(end, look);
}

/** Looks again until `look` finds something, or until a late request must have arrived. */
export async function lookAgain<T>(look: () => Promise<T | undefined>): Promise<T | undefined> {
  return lookUntil(Date.now() + LATE_MS, look);
}
