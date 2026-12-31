import type { DepsDeclaration, HostView } from "../../definition/deps.ts";
import type { DeclarableCode } from "../../envelope/catalog.ts";
import type { Warning } from "../../envelope/envelope.ts";
import { isFailed, type ReturnedFailure } from "../../envelope/fail.ts";
import type { Host } from "../../host/host.ts";
import { callApp } from "./app-code.ts";
import { Abandoned, type Cancellation } from "./cancellation.ts";
import { failedWith, fault, type Running, type Settled } from "./settled.ts";
import { droppedSuggestion } from "./suggest.ts";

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

const FACTORY_SUGGESTS = "only a handler may suggest a command, not the Dependencies factory";

export type Built =
  | { readonly ok: true; readonly deps: unknown }
  | { readonly ok: false; readonly settled: Settled };

/** Calls the Dependencies factory, and settles the Run when that gives no Dependencies. A cancelled Run gets those that were built, so that they are disposed. */
export async function buildDeps(
  declaration: DepsDeclaration,
  host: Host,
  view: HostView,
  running: Running,
): Promise<Built> {
  const { cancellation } = running;
  let deps: unknown;
  let failed: ReturnedFailure | null;
  try {
    const { default: factory } = await cancellation.wait(declaration.load);
    deps = await callApp(host, cancellation, () => factory(view));
    failed = isFailed(deps) ? deps : null;
  } catch (thrown) {
    return { ok: false, settled: fault(running, "prepare", thrown) };
  }
  if (failed === null) return { ok: true, deps };
  return { ok: false, settled: factoryFailure(running, declaration.errors ?? [], failed) };
}

function factoryFailure(
  running: Running,
  declared: readonly DeclarableCode[],
  failed: ReturnedFailure,
): Settled {
  if (failed.code === "INVALID_INPUT") return fault(running, "prepare", new TypeError(NO_INPUT));
  const { code, command } = failed;
  if (!declared.includes(code)) {
    const misuse = `fail('${code}') in the Dependencies factory needs '${code}' in defineCli's deps.errors`;
    return fault(running, "prepare", new TypeError(misuse));
  }
  if (command !== undefined) running.report(droppedSuggestion(command.path, FACTORY_SUGGESTS));
  return failedWith(running, "not_started", failed);
}

export async function disposeDeps(
  deps: unknown,
  host: Host,
  cancellation: Cancellation,
): Promise<Warning | null> {
  if ((typeof deps !== "object" && typeof deps !== "function") || deps === null) return null;
  try {
    if (!(Symbol.asyncDispose in deps)) return null;
    const dispose: unknown = deps[Symbol.asyncDispose];
    await callApp(host, cancellation, async () => {
      if (typeof dispose !== "function") {
        throw new TypeError("Expected the Dependencies' [Symbol.asyncDispose] to be a function");
      }
      await dispose.call(deps);
    });
  } catch (thrown) {
    return thrown instanceof Abandoned ? DISPOSE_OVERRAN : DISPOSE_FAILED;
  }
  return null;
}
