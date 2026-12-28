import { onTestFinished, vi } from "vitest";

const TICK_MS = 2;

/** Stops the clock that the client and the framework wait by, until the test ends or moves it. */
export function holdTheClock(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  onTestFinished(() => void vi.useRealTimers());
}

/** Makes that clock run `times` as fast, until the test ends. */
export function hurryTheClock(times = 25): void {
  holdTheClock();
  const ticking = setInterval(() => vi.advanceTimersByTime(times * TICK_MS), TICK_MS);
  onTestFinished(() => {
    clearInterval(ticking);
  });
}
