import { join, resolve } from "node:path";

import { describe, expect, test } from "vitest";

import { appDirs } from "./dirs.ts";

const home = join("/", "home", "ada");
const cwd = join("/", "work");

describe("appDirs on Windows", () => {
  test("puts config under %APPDATA% and the cache under %LOCALAPPDATA%", () => {
    const env = { APPDATA: join("/", "roaming"), LOCALAPPDATA: join("/", "local") };

    expect(appDirs({ cliName: "tool", env, cwd, home, platform: "win32" })).toEqual({
      config: join("/", "roaming", "tool"),
      cache: join("/", "local", "tool", "cache"),
    });
  });

  test("falls back to AppData under the home directory when the variables are unset", () => {
    expect(appDirs({ cliName: "tool", env: {}, cwd, home, platform: "win32" })).toEqual({
      config: join(home, "AppData", "Roaming", "tool"),
      cache: join(home, "AppData", "Local", "tool", "cache"),
    });
  });

  test("still gives way to <BIN>_CONFIG_DIR and <BIN>_CACHE_DIR", () => {
    const env = { MY_TOOL_CONFIG_DIR: resolve("/c"), MY_TOOL_CACHE_DIR: resolve("/k") };

    expect(appDirs({ cliName: "my-tool", env, cwd, home, platform: "win32" })).toEqual({
      config: resolve("/c"),
      cache: resolve("/k"),
    });
  });
});

describe("appDirs on Linux and macOS", () => {
  test("ignores a relative or empty XDG variable, as the XDG spec requires", () => {
    const env = { XDG_CONFIG_HOME: "relative", XDG_CACHE_HOME: "" };

    expect(appDirs({ cliName: "tool", env, cwd, home, platform: "darwin" })).toEqual({
      config: join(home, ".config", "tool"),
      cache: join(home, ".cache", "tool"),
    });
  });
});
