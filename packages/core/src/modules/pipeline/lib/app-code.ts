import type { Host } from "../../host/host.ts";
import type { Cancellation } from "./cancellation.ts";

/** Calls code of the app and waits for it with `Cancellation.wait`, then until an Uncaught error it left behind has been raised. */
export async function callApp<T>(
  host: Host,
  cancellation: Cancellation,
  code: () => Promise<T> | T,
): Promise<T> {
  try {
    return await cancellation.wait(code);
  } finally {
    await host.uncaught.raised();
  }
}
