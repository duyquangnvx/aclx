import { stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { z } from "zod";

import type { InputIssue } from "../../envelope/catalog.ts";
import { resolveValuePath, type ValuePath } from "../../schema/value-path.ts";
import { type AbsolutePath, errorCode, isAbsolutePath } from "../../workspace/workspace.ts";
import type { DeliveryFlags } from "./framework.ts";

/** How the caller chose to receive the result: the Envelope, one scalar, a file at its path, or the Payload on stdout. */
export type DeliveryMode =
  | { readonly kind: "envelope" }
  | { readonly kind: "value"; readonly path: ValuePath }
  | { readonly kind: "file"; readonly path: AbsolutePath }
  | { readonly kind: "stdout" };

type Chosen =
  | { readonly ok: true; readonly mode: DeliveryMode }
  | { readonly ok: false; readonly issue: InputIssue };

const STDOUT = "-";

function invalid(message: string): Chosen {
  return { ok: false, issue: { path: [], kind: "invalid", message } };
}

async function kindAt(path: string): Promise<"file" | "directory" | "missing"> {
  try {
    return (await stat(path)).isDirectory() ? "directory" : "file";
  } catch (error) {
    if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return "missing";
    throw error;
  }
}

async function outputTo(text: string, cwd: string): Promise<Chosen> {
  if (text === STDOUT) return { ok: true, mode: { kind: "stdout" } };
  const path = resolve(cwd, text);
  if (!isAbsolutePath(path)) throw new TypeError(`Expected an absolute path, got ${path}`);
  if ((await kindAt(dirname(path))) !== "directory") {
    return invalid(`--output: Expected an existing directory at ${dirname(path)}`);
  }
  if ((await kindAt(path)) === "directory") {
    return invalid(`--output: Expected a file path, got the directory ${path}`);
  }
  return { ok: true, mode: { kind: "file", path } };
}

/** Checks the delivery flags before the handler runs: the `--value` path against the output schema, the `--output` parent directory on disk. */
export async function chooseDelivery(
  flags: DeliveryFlags,
  output: z.core.$ZodType,
  cwd: string,
): Promise<Chosen> {
  const { value, output: to } = flags;
  if (value !== undefined && to !== undefined) {
    return invalid("--value and --output both choose how the result is delivered; give one");
  }
  if (to !== undefined) return outputTo(to, cwd);
  if (value === undefined) return { ok: true, mode: { kind: "envelope" } };
  const resolved = resolveValuePath(output, value);
  if (!resolved.ok) return invalid(resolved.message);
  return { ok: true, mode: { kind: "value", path: resolved.path } };
}
