import { isAbsolute, join, resolve } from "node:path";

import { cliVariable } from "./lib/variable.ts";

/** Where a CLI keeps its configuration and its cache; the framework computes them and never creates them. */
export type Dirs = { readonly config: string; readonly cache: string };

export type DirsOptions = {
  readonly cliName: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly home: string;
  readonly platform: NodeJS.Platform;
};

type Env = DirsOptions["env"];

function setting(env: Env, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === "" ? undefined : value;
}

function absoluteSetting(env: Env, name: string): string | undefined {
  const value = setting(env, name);
  return value !== undefined && isAbsolute(value) ? value : undefined;
}

function platformDirs({ cliName, env, home, platform }: DirsOptions): Dirs {
  if (platform === "win32") {
    const roaming = absoluteSetting(env, "APPDATA") ?? join(home, "AppData", "Roaming");
    const local = absoluteSetting(env, "LOCALAPPDATA") ?? join(home, "AppData", "Local");
    return { config: join(roaming, cliName), cache: join(local, cliName, "cache") };
  }
  const config = absoluteSetting(env, "XDG_CONFIG_HOME") ?? join(home, ".config");
  const cache = absoluteSetting(env, "XDG_CACHE_HOME") ?? join(home, ".cache");
  return { config: join(config, cliName), cache: join(cache, cliName) };
}

/**
 * A CLI's config and cache directories: `<BIN>_CONFIG_DIR` and `<BIN>_CACHE_DIR` (relative to `cwd`) when set,
 * else the XDG base directories, or `%APPDATA%` and `%LOCALAPPDATA%` on Windows.
 */
export function appDirs(options: DirsOptions): Dirs {
  const { cliName, env, cwd } = options;
  const defaults = platformDirs(options);
  const config = setting(env, cliVariable(cliName, "CONFIG_DIR"));
  const cache = setting(env, cliVariable(cliName, "CACHE_DIR"));
  return {
    config: config === undefined ? defaults.config : resolve(cwd, config),
    cache: cache === undefined ? defaults.cache : resolve(cwd, cache),
  };
}
