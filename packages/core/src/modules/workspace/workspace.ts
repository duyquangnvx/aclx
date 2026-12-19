import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { findGitRoot } from "../host/package-root.ts";
import {
  ContentStreamError,
  errorCode,
  FILE_MODE,
  renameWithRetry,
  type WritableContent,
  writeAtomically,
} from "./lib/atomic-write.ts";
import { mediaTypeOf } from "./media-types.ts";

declare const absolutePathBrand: unique symbol;

export type AbsolutePath = string & { readonly [absolutePathBrand]: true };

/** A file the framework checked exists: its absolute path, media type and size in bytes. */
export type FileRef = {
  readonly path: AbsolutePath;
  readonly mimeType: string;
  readonly size: number;
};

export { errorCode, renameWithRetry };
export type { WritableContent };

type WriteResult =
  | { readonly ok: true; readonly ref: FileRef }
  | {
      readonly ok: false;
      readonly failure: "write_failed" | "content_failed";
      readonly cause: unknown;
    };

/** Where delivered Content is written: the Run's Artifact directory, or the caller's `--output` path. */
export interface Destination {
  write(name: string, content: WritableContent, mimeType: string): Promise<WriteResult>;
  removeTemporary(): Promise<void>;
}

export type WorkspaceOptions = {
  readonly cliName: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly runId: string;
};

type RunDirectories = { readonly temporary: string; readonly artifacts: string };

const DIRECTORY_MODE = 0o700;
const GITIGNORE = "*\n";
const REMOVE_RETRIES = 5;

export function isAbsolutePath(path: string): path is AbsolutePath {
  return isAbsolute(path);
}

function absolute(path: string): AbsolutePath {
  const resolved = resolve(path);
  if (!isAbsolutePath(resolved)) throw new TypeError(`Expected an absolute path, got ${resolved}`);
  return resolved;
}

function workspaceVariable(cliName: string): string {
  return `${cliName.toUpperCase().replaceAll(/[^A-Z0-9]/gu, "_")}_WORKSPACE`;
}

/** The directory that holds `.<bin>/`: `<BIN>_WORKSPACE` against `cwd`, else the git root, else `cwd`. */
export function workspaceRoot({ cliName, env, cwd }: Omit<WorkspaceOptions, "runId">): string {
  const override = env[workspaceVariable(cliName)];
  if (override !== undefined && override !== "") return resolve(cwd, override);
  return findGitRoot(cwd) ?? cwd;
}

async function writeGitignore(directory: string): Promise<void> {
  try {
    await writeFile(join(directory, ".gitignore"), GITIGNORE, { mode: FILE_MODE, flag: "wx" });
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error;
  }
}

function runDirectories(options: WorkspaceOptions): RunDirectories & { readonly root: string } {
  const root = join(workspaceRoot(options), `.${options.cliName}`);
  return {
    root,
    temporary: join(root, "tmp", options.runId),
    artifacts: join(root, "artifacts", options.runId),
  };
}

async function create({ root, temporary, artifacts }: ReturnType<typeof runDirectories>) {
  await mkdir(root, { recursive: true, mode: DIRECTORY_MODE });
  await writeGitignore(root);
  await mkdir(temporary, { recursive: true, mode: DIRECTORY_MODE });
  await mkdir(artifacts, { recursive: true, mode: DIRECTORY_MODE });
}

/** The Workspace of one Run; nothing on disk exists until the first `write`. */
export function openWorkspace(options: WorkspaceOptions): Destination {
  let directories: RunDirectories | undefined;
  let created: Promise<void> | undefined;
  return {
    write: async (name, content, mimeType) => {
      try {
        const run = runDirectories(options);
        directories = run;
        created ??= create(run);
        await created;
        const target = join(run.artifacts, name);
        await writeAtomically(join(run.temporary, name), target, content);
        const { size } = await stat(target);
        return { ok: true, ref: { path: absolute(target), mimeType, size } };
      } catch (cause) {
        return failed(cause);
      }
    },
    removeTemporary: async () => {
      if (directories === undefined) return;
      await rm(directories.temporary, { recursive: true, force: true, maxRetries: REMOVE_RETRIES });
    },
  };
}

function failed(cause: unknown): WriteResult {
  const failure = cause instanceof ContentStreamError ? "content_failed" : "write_failed";
  return { ok: false, failure, cause };
}

/** The caller's `--output` file: every write replaces it atomically through a temporary file beside it, whatever the name. */
export function openCallerFile(path: AbsolutePath, runId: string): Destination {
  const temporary = join(dirname(path), `.${basename(path)}.${runId}.tmp`);
  const removeTemporary = async (): Promise<void> => {
    await rm(temporary, { force: true, maxRetries: REMOVE_RETRIES });
  };
  return {
    write: async (_name, content, mimeType) => {
      try {
        await writeAtomically(temporary, path, content);
        const { size } = await stat(path);
        return { ok: true, ref: { path, mimeType, size } };
      } catch (cause) {
        await removeTemporary();
        return failed(cause);
      }
    },
    removeTemporary,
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
