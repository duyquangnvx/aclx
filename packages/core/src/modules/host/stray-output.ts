import { AsyncLocalStorage } from "node:async_hooks";
import { Buffer } from "node:buffer";
import process from "node:process";
import { format } from "node:util";

type Watch = { stray: Error | null };

type Write = {
  readonly watch: Watch;
  readonly args: readonly unknown[];
  readonly by: (...args: unknown[]) => unknown;
};

const STDOUT_CONSOLE_METHODS = ["log", "info", "debug", "dir", "table"] as const;

const watches = new AsyncLocalStorage<Watch>();
let watching = 0;
let restore: (() => void) | undefined;

function override(target: object, key: string, value: unknown): () => void {
  const own = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { value, configurable: true, writable: true });
  return () => {
    if (own === undefined) Reflect.deleteProperty(target, key);
    else Object.defineProperty(target, key, own);
  };
}

function record({ watch, by }: Write, text: string): void {
  if (watch.stray !== null) return;
  watch.stray = new Error(
    `Stray output: code of the CLI wrote ${JSON.stringify(text)} to the process's standard output, which carries only the Envelope`,
  );
  Error.captureStackTrace(watch.stray, by);
}

function recordWrite(write: Write): boolean {
  const [chunk, ...rest] = write.args;
  record(write, chunk instanceof Uint8Array ? Buffer.from(chunk).toString("utf8") : String(chunk));
  const done = rest.find((each) => typeof each === "function");
  if (done !== undefined) {
    queueMicrotask(() => {
      Reflect.apply(done, undefined, []);
    });
  }
  return true;
}

function recordLine(write: Write): void {
  record(write, `${format(...write.args)}\n`);
}

function divert(target: object, key: string, recordInstead: (write: Write) => unknown): () => void {
  const original: unknown = Reflect.get(target, key);
  if (typeof original !== "function") throw new Error(`Expected a function at '${key}'`);
  const diverted = (...args: unknown[]): unknown => {
    const watch = watches.getStore();
    if (watch !== undefined) return recordInstead({ watch, args, by: diverted });
    const written: unknown = Reflect.apply(original, target, args);
    return written;
  };
  return override(target, key, diverted);
}

function patch(): () => void {
  const restores = [
    divert(process.stdout, "write", recordWrite),
    ...STDOUT_CONSOLE_METHODS.map((name) => divert(console, name, recordLine)),
  ];
  return () => {
    for (const each of restores.toReversed()) each();
  };
}

/** What work came to, and its Stray output: an `Error` whose stack leads to the first write, or null. */
export type Watched<T> = { readonly value: T; readonly stray: Error | null };

/** Does work while keeping what it writes to the real stdout, the console included, from getting there. What code outside the work writes meanwhile, such as the report of a test runner, goes where it always does. Overlapping calls share one patch, which is removed when the last one ends, so work that was left behind finds the globals as they were. */
export async function watchStrayOutput<T>(work: () => Promise<T>): Promise<Watched<T>> {
  const watch: Watch = { stray: null };
  watching += 1;
  restore ??= patch();
  try {
    const value = await watches.run(watch, work);
    return { value, stray: watch.stray };
  } finally {
    watching -= 1;
    if (watching === 0) {
      restore?.();
      restore = undefined;
    }
  }
}
