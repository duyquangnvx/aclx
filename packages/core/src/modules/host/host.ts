interface OutputStream {
  readonly isTTY: boolean;
  write(chunk: string | Uint8Array): void;
}

interface PayloadStream extends OutputStream {
  drained(): Promise<void>;
}

interface InputStream {
  readonly isTTY: boolean;
  bytes(): Promise<Uint8Array>;
}

/** A process signal by which whoever runs the CLI asks a Run to stop. */
export type Interrupt = "SIGINT" | "SIGTERM";

/** Everything a Run reads from or writes to outside the CLI's own code. `end` ends the process with the exit code that was set, once everything written to `stdout` and `stderr` has been written out. `stdout` takes every `write` and queues what its reader has not read yet; `drained` resolves once it can take more without a longer queue, and after the timers that are due had their turn. `onInterrupt` calls `listener` with every Interrupt; without a listener an Interrupt ends the process. Disposing it removes the listener once the output has been written out, so that no Interrupt cuts it off, or a little later when its reader does not take it. */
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
  now(): number;
  runId(): string;
  setExitCode(code: number): void;
  onInterrupt(listener: (signal: Interrupt) => void): Disposable;
  end(): Promise<void>;
  runHandler<T>(run: () => Promise<T> | T): Promise<T>;
}
