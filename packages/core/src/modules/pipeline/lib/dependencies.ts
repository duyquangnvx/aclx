import type { DepsDeclaration, HostView } from "../../definition/deps.ts";
import { type Failed, isFailed } from "../../envelope/fail.ts";
import type { Warning } from "../../envelope/envelope.ts";
import type { Host } from "../../host/host.ts";

const DISPOSE_FAILED: Warning = {
  code: "DISPOSE_FAILED",
  message: "Disposing the Dependencies failed",
};

export type Built =
  | { readonly ok: true; readonly deps: unknown }
  | { readonly ok: false; readonly thrown: unknown }
  | { readonly ok: false; readonly failed: Failed };

export async function buildDeps(
  declaration: DepsDeclaration,
  host: Host,
  view: HostView,
): Promise<Built> {
  let deps: unknown;
  try {
    const { default: factory } = await declaration.load();
    deps = await host.runHandler(async () => factory(view));
  } catch (thrown) {
    return { ok: false, thrown };
  }
  if (!isFailed(deps)) return { ok: true, deps };
  const { code } = deps;
  if ((declaration.errors ?? []).includes(code)) return { ok: false, failed: deps };
  const misuse = `fail('${code}') in the Dependencies factory needs '${code}' in defineCli's deps.errors`;
  return { ok: false, thrown: new TypeError(misuse) };
}

export async function disposeDeps(deps: unknown, host: Host): Promise<Warning | null> {
  if ((typeof deps !== "object" && typeof deps !== "function") || deps === null) return null;
  if (!(Symbol.asyncDispose in deps)) return null;
  const dispose: unknown = deps[Symbol.asyncDispose];
  try {
    await host.runHandler(async () => {
      if (typeof dispose !== "function") {
        throw new TypeError("Expected the Dependencies' [Symbol.asyncDispose] to be a function");
      }
      await dispose.call(deps);
    });
  } catch {
    return DISPOSE_FAILED;
  }
  return null;
}
