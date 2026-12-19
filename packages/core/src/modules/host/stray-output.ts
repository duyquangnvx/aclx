import { Buffer } from "node:buffer";
import process from "node:process";
import { format } from "node:util";

type Watch = { readonly written: string[] };

const STDOUT_CONSOLE_METHODS = ["log", "info", "debug", "dir", "table"] as const;

const watches = new Set<Watch>();
let restore: (() => void) | undefined;

function record(text: string): void {
  for (const watch of watches) watch.written.push(text);
}

function override(target: object, key: string, value: unknown): () => void {
  const own = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { value, configurable: true, writable: true });
  return () => {
    if (own === undefined) Reflect.deleteProperty(target, key);
    else Object.defineProperty(target, key, own);
  };
}

function write(chunk: unknown, ...rest: unknown[]): boolean {
  record(chunk instanceof Uint8Array ? Buffer.from(chunk).toString("utf8") : String(chunk));
  const done = rest.find((each) => typeof each === "function");
  if (done !== undefined) {
    queueMicrotask(() => {
      Reflect.apply(done, undefined, []);
    });
  }
  return true;
}

function patch(): () => void {
  const restores = [
    override(process.stdout, "write", write),
    ...STDOUT_CONSOLE_METHODS.map((name) =>
      override(console, name, (...args: unknown[]): void => record(`${format(...args)}\n`)),
    ),
  ];
  return () => {
    for (const each of restores.toReversed()) each();
  };
}

/** Runs app code while catching what it writes to the real stdout, the console included; anything caught throws an `Error` reporting Stray output. Overlapping calls share one patch, which is removed when the last one ends. */
export async function catchStrayOutput<T>(run: () => Promise<T> | T): Promise<T> {
  const watch: Watch = { written: [] };
  watches.add(watch);
  restore ??= patch();
  let value: T;
  try {
    value = await run();
  } finally {
    watches.delete(watch);
    if (watches.size === 0) {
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
