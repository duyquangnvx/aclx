import { AsyncLocalStorage } from "node:async_hooks";
import { Buffer } from "node:buffer";
import process from "node:process";
import { format } from "node:util";

type Watch = { readonly written: string[] };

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

function recordWrite({ written }: Watch, [chunk, ...rest]: readonly unknown[]): boolean {
  written.push(chunk instanceof Uint8Array ? Buffer.from(chunk).toString("utf8") : String(chunk));
  const done = rest.find((each) => typeof each === "function");
  if (done !== undefined) {
    queueMicrotask(() => {
      Reflect.apply(done, undefined, []);
    });
  }
  return true;
}

function recordLine({ written }: Watch, args: readonly unknown[]): void {
  written.push(`${format(...args)}\n`);
}

function divert(
  target: object,
  key: string,
  record: (watch: Watch, args: readonly unknown[]) => unknown,
): () => void {
  const original: unknown = Reflect.get(target, key);
  if (typeof original !== "function") throw new Error(`Expected a function at '${key}'`);
  return override(target, key, (...args: unknown[]): unknown => {
    const watch = watches.getStore();
    if (watch !== undefined) return record(watch, args);
    const written: unknown = Reflect.apply(original, target, args);
    return written;
  });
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

/** Runs app code while catching what it writes to the real stdout, the console included; anything caught throws an `Error` reporting Stray output. What code outside the call writes meanwhile, such as the report of a test runner, goes where it always does. Overlapping calls share one patch, which is removed when the last one ends. */
export async function catchStrayOutput<T>(run: () => Promise<T> | T): Promise<T> {
  const watch: Watch = { written: [] };
  watching += 1;
  restore ??= patch();
  let value: T;
  try {
    value = await watches.run(watch, run);
  } finally {
    watching -= 1;
    if (watching === 0) {
      restore?.();
      restore = undefined;
    }
  }
  if (watch.written.length > 0) {
    throw new Error(
      `Stray output: the handler, or code it calls, wrote ${JSON.stringify(watch.written.join(""))} to the process's standard output, which carries only the Envelope`,
    );
  }
  return value;
}
