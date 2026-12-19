interface OutputStream {
  readonly isTTY: boolean;
  write(chunk: string | Uint8Array): void;
}

interface InputStream {
  readonly isTTY: boolean;
  bytes(): Promise<Uint8Array>;
}

/** Everything a Run reads from or writes to outside the CLI's own code. */
export interface Host {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly tmpdir: string;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  packageRoot(): string | null;
  readonly stdin: InputStream;
  readonly stdout: OutputStream;
  readonly stderr: OutputStream;
  now(): number;
  runId(): string;
  setExitCode(code: number): void;
  runHandler<T>(run: () => Promise<T> | T): Promise<T>;
}
