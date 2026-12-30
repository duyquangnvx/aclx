import type { Secrets } from "../secrets/secrets.ts";

interface OutputStream {
  readonly isTTY: boolean;
  write(chunk: string | Uint8Array): void;
}

/** Why a stream did not take what was written to it: its reader is gone, or the write failed for another reason, such as a full disk. */
export type OutputFailure =
  | { readonly kind: "closed" }
  | { readonly kind: "failed"; readonly cause: unknown };

/** A stream that takes every `write` and queues what its reader has not read yet; `drained` resolves once it can take more without a longer queue, or never will, and after the timers that are due had their turn. `written` resolves once nothing is queued, with the first failure if there was one; `failed` resolves at that failure, and never without one. */
export interface PayloadStream extends OutputStream {
  drained(): Promise<void>;
  written(): Promise<OutputFailure | null>;
  readonly failed: Promise<OutputFailure>;
}

interface InputStream {
  readonly isTTY: boolean;
  bytes(signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>>;
}

/** The Uncaught errors, for which Node ends the process: `listen` calls the listener for each one from then on instead, until `restore`. `raised` gives those since then, one whose promise has just rejected included. */
export interface UncaughtErrors {
  listen(listener: (error: unknown) => void): void;
  raised(): Promise<readonly unknown[]>;
  restore(): void;
}

export const INTERRUPTS = ["SIGINT", "SIGTERM"] as const;

/** A process signal by which whoever runs the CLI asks a Run to stop. */
export type Interrupt = (typeof INTERRUPTS)[number];

type UnusableProxyVariable = string;

/** How a call of npm ended: with an exit code, or null when a signal ended it, and what it wrote; or never begun, because the running Node, at the path `node`, has no npm beside it. */
export type NpmEnd =
  | {
      readonly kind: "ended";
      readonly exitCode: number | null;
      readonly stdout: string;
      readonly stderr: string;
    }
  | { readonly kind: "absent"; readonly node: string };

/** Everything a Run reads from or writes to outside the CLI's own code. `npm` runs the npm that ships with the running Node; when `signal` is aborted it kills that npm and rejects, as `stdin.bytes` stops reading and rejects, so that neither keeps the process alive. `end` ends the process with the exit code that was set, once `stdout` and `stderr` have been written out; disposing what `onInterrupt` returned leaves Interrupts to Node again at that moment too, or a little later when a reader does not take the output. */
export interface Host {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly tmpdir: string;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  packageRoot(): string | null;
  readonly stdin: InputStream;
  readonly stdout: PayloadStream;
  readonly stderr: OutputStream;
  readonly uncaught: UncaughtErrors;
  now(): number;
  runId(): string;
  setExitCode(code: number): void;
  onInterrupt(listener: (signal: Interrupt) => void): Disposable;
  end(): Promise<void>;
  useProxy(note: Secrets["noteForInspect"]): Promise<UnusableProxyVariable | null>;
  npm(args: readonly string[], signal: AbortSignal): Promise<NpmEnd>;
  runHandler<T>(run: () => Promise<T> | T): Promise<T>;
}
