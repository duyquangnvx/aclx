import { open, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

import { errorCode } from "../../workspace/workspace.ts";
import type { OpenedFile, Resolution } from "./define-type.ts";

export const STDIN = "-";

async function assertReadable(path: string): Promise<void> {
  const descriptor = await open(path, "r");
  await descriptor.close();
}

/** Opens an existing regular file lazily: reads happen only when asked. */
export function openPath(path: string): OpenedFile {
  return {
    path,
    read: async (position, length) => {
      const descriptor = await open(path, "r");
      try {
        const buffer = new Uint8Array(length);
        const { bytesRead } = await descriptor.read(buffer, 0, length, position);
        return buffer.subarray(0, bytesRead);
      } finally {
        await descriptor.close();
      }
    },
    bytes: async () => new Uint8Array(await readFile(path)),
  };
}

function openBytes(path: string | null, bytes: () => Promise<Uint8Array<ArrayBuffer>>): OpenedFile {
  return {
    path,
    read: async (position, length) => (await bytes()).subarray(position, position + length),
    bytes,
  };
}

export type OpenIo = {
  readonly cwd: string;
  readonly stdin: () => Promise<Uint8Array<ArrayBuffer>>;
};

/** Opens the path a wire value names, against the working directory, or stdin for `-`. */
export async function openWire(wire: string, io: OpenIo): Promise<Resolution<OpenedFile>> {
  if (wire === STDIN) return { ok: true, source: openBytes(null, io.stdin) };
  const absolute = resolve(io.cwd, wire);
  let code: string | undefined;
  try {
    const stats = await stat(absolute);
    if (stats.isFile()) {
      await assertReadable(absolute);
      return { ok: true, source: openPath(absolute) };
    }
    code = stats.isDirectory() ? "EISDIR" : "not a regular file";
  } catch (error) {
    code = errorCode(error) ?? String(error);
  }
  return { ok: false, message: `Expected a readable file at ${absolute} (${code})` };
}
