import { mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { z } from "zod";

import { findGitRoot } from "../host/package-root.ts";
import {
  ContentStreamError,
  couldNotWrite,
  errorCode,
  FILE_MODE,
  removed,
  renameWithRetry,
  type WritableContent,
  writeAtomically,
} from "./lib/atomic-write.ts";
import { mediaTypeOf } from "./media-types.ts";
import { cliVariable, variableIn } from "./variable.ts";

const DIRECTORY_MODE = 0o700;

declare const absolutePathBrand: unique symbol;

export type AbsolutePath = string & { readonly [absolutePathBrand]: true };

/** A file the framework checked exists: its absolute path, media type and size in bytes. */
export type FileRef = {
  readonly path: AbsolutePath;
  readonly mimeType: string;
  readonly size: number;
};

export { couldNotWrite, DIRECTORY_MODE, errorCode, removed, renameWithRetry, writeAtomically };
export type { WritableContent };

type WriteResult =
  | { readonly ok: true; readonly ref: FileRef }
  | {
      readonly ok: false;
      readonly failure: "write_failed" | "content_failed";
      readonly cause: unknown;
    };

type Cleanup = "removed" | "left";

/** What a Run keeps on disk only while it works. `removeTemporary` never throws and touches only paths its owner created. */
export interface Temporary {
  removeTemporary(): Promise<Cleanup>;
}

/** Where delivered Content is written: the Run's Artifact directory, or the caller's `--output` path; call `removeTemporary` once after the last write. Once the `over` it was opened with is aborted, every write fails, one that is under way included, and no file appears or changes. */
export interface Destination extends Temporary {
  write(name: string, content: WritableContent, mimeType: string): Promise<WriteResult>;
}

export type WorkspaceOptions = {
  readonly cliName: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly runId: string;
};

const GITIGNORE = "*\n";

export function isAbsolutePath(path: string): path is AbsolutePath {
  return isAbsolute(path);
}

/** An absolute path the framework issued, checked as a refined string so that JSON Schema can describe it. */
export const absolutePathSchema: z.ZodType<AbsolutePath, string> = z
  .string()
  .refine(isAbsolutePath);

export const fileRefSchema: z.ZodType<FileRef> = z.object({
  path: absolutePathSchema,
  mimeType: z.string(),
  size: z.number(),
});

function absolute(path: string): AbsolutePath {
  const resolved = resolve(path);
  if (!isAbsolutePath(resolved)) throw new TypeError(`Expected an absolute path, got ${resolved}`);
  return resolved;
}

type RootOptions = Omit<WorkspaceOptions, "runId">;

function namedRoot({ cliName, env, cwd }: RootOptions): string | undefined {
  const override = variableIn(env, cliVariable(cliName, "WORKSPACE"));
  return override === undefined ? undefined : resolve(cwd, override);
}

/** The directory that holds `.<bin>/`: `<BIN>_WORKSPACE` against `cwd`, else the git root, else `cwd`. */
export function workspaceRoot(options: RootOptions): string {
  const { cwd } = options;
  return namedRoot(options) ?? findGitRoot(cwd) ?? cwd;
}

const NOTHING_THERE: ReadonlySet<string | undefined> = new Set(["ENOENT", "ENOTDIR"]);

async function realPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (!NOTHING_THERE.has(errorCode(error))) throw error;
    const parent = dirname(path);
    return parent === path ? path : join(await realPath(parent), basename(path));
  }
}

/** The root by the rule of `workspaceRoot`, as one path however `cwd` or `<BIN>_WORKSPACE` writes it: through links, and in the case the file system has. It need not exist; the call fails when the file system does not tell. */
export async function projectRoot(options: RootOptions): Promise<string> {
  const named = namedRoot(options);
  if (named !== undefined) return realPath(named);
  const cwd = await realPath(options.cwd);
  return findGitRoot(cwd) ?? cwd;
}

async function writeGitignore(directory: string): Promise<void> {
  try {
    await writeFile(join(directory, ".gitignore"), GITIGNORE, { mode: FILE_MODE, flag: "wx" });
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
  }
}

function runDirectories(options: WorkspaceOptions) {
  const root = join(workspaceRoot(options), `.${options.cliName}`);
  return {
    root,
    temporary: join(root, "tmp", options.runId),
    artifacts: join(root, "artifacts", options.runId),
  };
}

/** The Workspace of one Run; nothing on disk exists until the first `write`. */
export function openWorkspace(options: WorkspaceOptions, over?: AbortSignal): Destination {
  let ownTemporary: string | undefined;
  let created: Promise<void> | undefined;
  const create = async ({ root, temporary, artifacts }: ReturnType<typeof runDirectories>) => {
    await mkdir(root, { recursive: true, mode: DIRECTORY_MODE });
    await writeGitignore(root);
    await mkdir(temporary, { recursive: true, mode: DIRECTORY_MODE });
    ownTemporary = temporary;
    await mkdir(artifacts, { recursive: true, mode: DIRECTORY_MODE });
  };
  return {
    write: async (name, content, mimeType) => {
      try {
        over?.throwIfAborted();
        const run = runDirectories(options);
        created ??= create(run);
        await created;
        const target = join(run.artifacts, name);
        const written = await writeAtomically(join(run.temporary, name), target, content, over);
        if (!written.ok) return failed(written.cause);
        const { size } = await stat(target);
        return { ok: true, ref: { path: absolute(target), mimeType, size } };
      } catch (cause) {
        return failed(cause);
      }
    },
    removeTemporary: async () => {
      if (ownTemporary === undefined) return "removed";
      return (await removed(ownTemporary, true)) ? "removed" : "left";
    },
  };
}

function failed(cause: unknown): WriteResult {
  const failure = cause instanceof ContentStreamError ? "content_failed" : "write_failed";
  return { ok: false, failure, cause };
}

/** The caller's `--output` file: every write replaces it atomically through a temporary file beside it, whatever the name. */
export function openCallerFile(path: AbsolutePath, runId: string, over: AbortSignal): Destination {
  const temporary = join(dirname(path), `.${basename(path)}.${runId}.tmp`);
  let cleanup: Cleanup = "removed";
  return {
    write: async (_name, content, mimeType) => {
      const written = await writeAtomically(temporary, path, content, over);
      if (!written.ok) {
        if (written.temporaryLeft) cleanup = "left";
        return failed(written.cause);
      }
      try {
        const { size } = await stat(path);
        return { ok: true, ref: { path, mimeType, size } };
      } catch (cause) {
        return failed(cause);
      }
    },
    removeTemporary: async () => {
      if (cleanup === "removed") return cleanup;
      cleanup = (await removed(temporary)) ? "removed" : "left";
      return cleanup;
    },
  };
}

/** A File reference to an existing file, `path` resolved against `cwd`; throws when no file is there. */
export async function refFile(path: string, cwd: string): Promise<FileRef> {
  const resolved = absolute(resolve(cwd, path));
  const stats = await stat(resolved).catch((error: unknown) => {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  });
  if (stats?.isFile() !== true) {
    throw new Error(`artifacts.ref() expected a file at ${resolved}`);
  }
  return { path: resolved, mimeType: mediaTypeOf(resolved), size: stats.size };
}
