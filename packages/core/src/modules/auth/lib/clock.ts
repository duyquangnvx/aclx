import type { Host } from "../../host/host.ts";

/** Milliseconds since the epoch, which go on from the Host's clock and never jump while the Run lasts. */
export type Clock = () => number;

export function clockOf(host: Pick<Host, "now">): Clock {
  const startedAt = host.now();
  const started = performance.now();
  return () => startedAt + performance.now() - started;
}
