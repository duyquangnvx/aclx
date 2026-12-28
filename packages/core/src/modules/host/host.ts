import type { Secrets } from "../binding/secrets.ts";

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
  bytes(): Promise<Uint8Array<ArrayBuffer>>;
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

/** Everything a Run reads from or writes to outside the CLI's own code. `useProxy` sends the later requests of the process through the proxy that `env` names, tells `note` its credentials, and gives the name of a variable whose address cannot be used, or the names joined by "or" when only Node knows which one. `end` ends the process with the exit code that was set, once `stdout` and `stderr` have been written out; disposing what `onInterrupt` returned leaves Interrupts to Node again at that moment too, or a little later when a reader does not take the output. */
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
  useProxy(note: Secrets["noteForInspect"]): Promise<string | null>;
  runHandler<T>(run: () => Promise<T> | T): Promise<T>;
}
