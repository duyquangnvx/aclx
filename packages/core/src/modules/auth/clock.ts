import type { Host } from "../host/host.ts";

/** Milliseconds since the epoch, which go on from the Host's clock and never jump while the Run lasts. */
export type Clock = () => number;

export function clockOf(host: Pick<Host, "now">): Clock {
  const startedAt = host.now();
  const started = performance.now();
  return () => startedAt + performance.now() - started;
}

/** Waits, but no longer than until the signal is aborted. */
export async function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  const { promise, resolve } = Promise.withResolvers<void>();
  const wake = (): void => {
    resolve();
  };
  const timer = setTimeout(wake, ms);
  signal.addEventListener("abort", wake, { once: true });
  await promise;
  clearTimeout(timer);
  signal.removeEventListener("abort", wake);
}
