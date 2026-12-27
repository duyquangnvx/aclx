import { createHash } from "node:crypto";
import { join } from "node:path";

import { z } from "zod";

import { type Attempt, failed, needsPerson, type Unusable } from "../envelope/attempt.ts";
import type { Host } from "../host/host.ts";
import { appDirs } from "../workspace/dirs.ts";
import { projectRoot } from "../workspace/workspace.ts";
import { because, openStore } from "./store.ts";

/** The root of a project and the name of the Profile a person chose for it. */
export type ProjectProfile = { readonly root: string; readonly profile: string };

/** The project that the working directory is in, and whether it had a Project Profile until now. */
export type Unbound = { readonly root: string; readonly removed: boolean };

/** How many Project Profiles name one Profile. With `unread`, the count left out what it could not read, and why. */
export type Naming = { readonly count: number; readonly unread: Unusable | null };

/**
 * The Project Profiles of a CLI, kept in its configuration directory. Whether a Profile exists is the caller's to
 * check. `current`, `bind` and `unbind` are about the project that the working directory is in. `bind` never replaces
 * a file it cannot read, and `unbind` takes such a file away too. `naming` counts those that name the Profile.
 */
export interface Projects {
  current(): Promise<Attempt<ProjectProfile | null>>;
  bind(profile: string): Promise<Attempt<ProjectProfile>>;
  unbind(): Promise<Attempt<Unbound>>;
  naming(profile: string): Promise<Naming>;
}

type Surroundings = Pick<Host, "env" | "cwd" | "home" | "platform">;

const DIRECTORY = "projects";

const fileSchema = z.strictObject({ root: z.string(), profile: z.string() });

function nameOf(root: string): string {
  return createHash("sha256").update(root).digest("hex");
}

/** Opens the Project Profiles of a CLI without touching the disk. */
export function openProjects(
  cliName: string,
  { env, cwd, home, platform }: Surroundings,
): Projects {
  const directory = join(appDirs({ cliName, env, cwd, home, platform }).config, DIRECTORY);
  const files = openStore(directory, "a Project Profile", fileSchema);

  const findRoot = async (): Promise<Attempt<string>> => {
    try {
      return { ok: true, value: await projectRoot({ cliName, env, cwd }) };
    } catch (cause) {
      const message = `Could not find the project of ${cwd} ${because(cause)}. Name a Profile with --profile, or ask the user to make the directory readable`;
      return failed(needsPerson(message));
    }
  };

  return {
    current: async () => {
      const stored = await files.names();
      if (!stored.ok) return stored;
      if (stored.value.length === 0) return { ok: true, value: null };
      const root = await findRoot();
      return root.ok ? files.read(nameOf(root.value)) : root;
    },
    bind: async (profile) => {
      const root = await findRoot();
      if (!root.ok) return root;
      const name = nameOf(root.value);
      const before = await files.read(name);
      if (!before.ok) return before;
      const bound = { root: root.value, profile };
      const written = await files.write(name, bound);
      return written.ok ? { ok: true, value: bound } : written;
    },
    unbind: async () => {
      const root = await findRoot();
      if (!root.ok) return root;
      const removed = await files.remove(nameOf(root.value));
      if (!removed.ok) return removed;
      return { ok: true, value: { root: root.value, removed: removed.value } };
    },
    naming: async (profile) => {
      const names = await files.names();
      if (!names.ok) return { count: 0, unread: names.problem };
      const bound = await Promise.all(names.value.map(async (name) => files.read(name)));
      return {
        count: bound.filter((file) => file.ok && file.value?.profile === profile).length,
        unread: bound.find((file) => !file.ok)?.problem ?? null,
      };
    },
  };
}
