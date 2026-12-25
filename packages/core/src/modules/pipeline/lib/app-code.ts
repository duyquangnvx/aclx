import type { Host } from "../../host/host.ts";
import type { Cancellation } from "./cancellation.ts";

/** Calls code of the app and waits for it with `Cancellation.wait`. Its Stray output is caught for as long as the framework waits, so code it abandons leaves the globals as they were. */
export async function callApp<T>(
  host: Host,
  cancellation: Cancellation,
  code: () => Promise<T> | T,
): Promise<T> {
  return host.runHandler(async () => cancellation.wait(code));
}
