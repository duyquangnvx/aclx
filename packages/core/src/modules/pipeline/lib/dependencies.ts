import type { DepsDeclaration, HostView } from "../../definition/deps.ts";
import { type Failed, isFailed } from "../../envelope/fail.ts";
import type { Warning } from "../../envelope/envelope.ts";
import type { Host } from "../../host/host.ts";
import { Abandoned, type Cancellation } from "./cancellation.ts";

const NO_INPUT =
  "fail('INVALID_INPUT') in the Dependencies factory: only a handler or a plan gets the input it reports on";

const DISPOSE_FAILED: Warning = {
  code: "DISPOSE_FAILED",
  message: "Disposing the Dependencies failed",
};

const DISPOSE_OVERRAN: Warning = {
  code: DISPOSE_FAILED.code,
  message: "Disposing the Dependencies did not end within the Grace period",
};

export type Built =
  | { readonly kind: "built"; readonly deps: unknown }
  | { readonly kind: "thrown"; readonly thrown: unknown }
  | { readonly kind: "failed"; readonly failed: Failed };

export async function buildDeps(
  declaration: DepsDeclaration,
  host: Host,
  view: HostView,
  cancellation: Cancellation,
): Promise<Built> {
  let deps: unknown;
  try {
    const { default: factory } = await cancellation.wait(declaration.load);
    deps = await host.runHandler(async () => cancellation.wait(() => factory(view)));
  } catch (thrown) {
    return { kind: "thrown", thrown };
  }
  if (!isFailed(deps)) return { kind: "built", deps };
  if (deps.code === "INVALID_INPUT") return { kind: "thrown", thrown: new TypeError(NO_INPUT) };
  const { code } = deps;
  if ((declaration.errors ?? []).includes(code)) return { kind: "failed", failed: deps };
  const misuse = `fail('${code}') in the Dependencies factory needs '${code}' in defineCli's deps.errors`;
  return { kind: "thrown", thrown: new TypeError(misuse) };
}

export async function disposeDeps(
  deps: unknown,
  host: Host,
  cancellation: Cancellation,
): Promise<Warning | null> {
  if ((typeof deps !== "object" && typeof deps !== "function") || deps === null) return null;
  if (!(Symbol.asyncDispose in deps)) return null;
  const dispose: unknown = deps[Symbol.asyncDispose];
  try {
    await host.runHandler(async () =>
      cancellation.wait(async () => {
        if (typeof dispose !== "function") {
          throw new TypeError("Expected the Dependencies' [Symbol.asyncDispose] to be a function");
        }
        await dispose.call(deps);
      }),
    );
  } catch (thrown) {
    return thrown instanceof Abandoned ? DISPOSE_OVERRAN : DISPOSE_FAILED;
  }
  return null;
}
