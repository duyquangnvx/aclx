import { defineCli, defineCommand, type DepsFactory, type HostView, next, t } from "@aclx/core";
import { testCli } from "@aclx/core/testing";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

import { cli } from "./app/cli.ts";
import createDeps, { type Api, type AppDeps } from "./app/deps.ts";
import { settings } from "./app/settings.ts";

const commands = { find: async () => import("./app/commands/find.ts") };
const deps = { load: async () => import("./app/deps.ts") };

const plain = { load: async () => ({ default: (_view: HostView): AppDeps => createdDeps() }) };

function createdDeps(): AppDeps {
  return { api: { close: async () => true } };
}

describe("the factory's view", () => {
  test("holds the Settings as their schemas give them, beside the Host", () => {
    expect<HostView<typeof settings>["settings"]>().type.toBe<{
      url: string;
      timeoutMs: number;
      verify?: boolean | undefined;
    }>();
    expect<HostView<typeof settings>>().type.toHaveProperty("env");
    expect<HostView>().type.not.toHaveProperty("settings");
  });

  test("types a DepsFactory", () => {
    expect<DepsFactory<"AUTH_REQUIRED", HostView<typeof settings>>>().type.toBeAssignableFrom(
      createDeps,
    );
    expect<DepsFactory>().type.not.toBeAssignableFrom(createDeps);
  });

  test("may be taken without the Settings, or with an empty declaration", () => {
    expect(defineCli).type.toBeCallableWith({ name: "x", settings, commands, deps: plain });
    expect(defineCli).type.toBeCallableWith({ name: "x", settings: {}, commands, deps: plain });
  });
});

describe("a factory that asks for Settings the CLI does not declare", () => {
  test("is an error when the CLI has none", () => {
    expect(defineCli({ name: "x", commands, deps })).type.toRaiseError(
      "The deps factory asks for other Settings than those defineCli({ settings }) declares",
    );
  });

  test("is an error for one missing or optional key too", () => {
    const { url } = settings;
    const { verify } = settings;
    expect(defineCli({ name: "x", settings: { url }, commands, deps })).type.toRaiseError(
      "The deps factory asks for other Settings than those defineCli({ settings }) declares",
    );
    const asksOptional = {
      load: async () => ({
        default: (_view: HostView<{ verify: typeof verify }>): AppDeps => createdDeps(),
      }),
    };
    expect(defineCli({ name: "x", commands, deps: asksOptional })).type.toRaiseError(
      "The deps factory asks for other Settings than those defineCli({ settings }) declares",
    );
  });

  test("is an error when a Setting has another type", () => {
    const other = { ...settings, url: z.number() };
    expect(defineCli({ name: "x", settings: other, commands, deps })).type.toRaiseError(
      "The deps factory asks for other Settings than those defineCli({ settings }) declares",
    );
  });
});

describe("a Setting's key", () => {
  test("may not be one whose variable the framework owns", () => {
    const text = z.string();
    expect(
      defineCli({ name: "x", settings: { token: text }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'token' would be read from a variable the framework owns");
    expect(
      defineCli({ name: "x", settings: { profile: text }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'profile' would be read from a variable the framework owns");
    expect(
      defineCli({ name: "x", settings: { workspace: text }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'workspace' would be read from a variable the framework owns");
    expect(
      defineCli({ name: "x", settings: { configDir: text }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'configDir' would be read from a variable the framework owns");
    expect(
      defineCli({ name: "x", settings: { cacheDir: text }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'cacheDir' would be read from a variable the framework owns");
    expect(
      defineCli({ name: "x", settings: { token: z.array(text) }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'token' would be read from a variable the framework owns");
  });

  test("may not have the name of a Reserved flag", () => {
    expect(
      defineCli({ name: "x", settings: { timeout: z.number() }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'timeout' has the name of --timeout, a Reserved name");
    expect(
      defineCli({ name: "x", settings: { noCache: z.boolean() }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'noCache' has the name of --no-cache, a Reserved name");
  });

  test("has to give its variable one name", () => {
    expect(
      defineCli({ name: "x", settings: { Url: z.string() }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'Url' must not start with a capital");
    expect(
      defineCli({ name: "x", settings: { baseURL: z.string() }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'baseURL' must not have two capitals in a row, '_' or '-'");
  });
});

describe("a Setting's schema", () => {
  test("may be any scalar, with a default or optional", () => {
    expect(defineCli).type.toBeCallableWith({
      name: "x",
      settings: {
        region: z.enum(["eu", "us"]).default("eu"),
        ratio: z.number().optional(),
        host: z.url().transform((text) => new URL(text).host),
      },
      commands,
      deps: plain,
    });
  });

  test("may not be anything else", () => {
    expect(
      defineCli({
        name: "x",
        settings: { tags: z.array(z.string()) },
        commands,
        deps: plain,
      }),
    ).type.toRaiseError("Setting 'tags' must be a string, a number or a boolean");
    expect(
      defineCli({
        name: "x",
        settings: { retry: z.object({ times: z.number() }) },
        commands,
        deps: plain,
      }),
    ).type.toRaiseError("Setting 'retry' must be a string, a number or a boolean");
    expect(
      defineCli({ name: "x", settings: { cert: t.file() }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'cert' must be a string, a number or a boolean");
    expect(
      defineCli({ name: "x", settings: { extra: z.any() }, commands, deps: plain }),
    ).type.toRaiseError("Setting 'extra' must be a string, a number or a boolean");
  });
});

describe("a CLI with Settings", () => {
  test("keeps deps and next() typed, and gives a handler no Settings", () => {
    defineCommand({
      description: "Peek",
      output: z.string(),
      execution: { effect: "read" },
      run: (args) => {
        expect(args).type.not.toHaveProperty("settings");
        expect(args.deps).type.toBe<{ api: Api }>();
        return "";
      },
    });
    expect(next).type.toBeCallableWith("close", { id: "1" });
    expect(next).type.not.toBeCallableWith("close", { id: 1 });
  });

  test("lets testCli run its real factory or another in its place", async () => {
    expect(testCli).type.toBeCallableWith(cli, { deps: createDeps });
    expect(testCli).type.toBeCallableWith(cli, {
      deps: (view: HostView<typeof settings>) => ({
        ...createDeps(view),
        api: { close: async () => view.settings.timeoutMs > 1 },
      }),
    });
    expect(testCli).type.toBeCallableWith(cli, { deps: createdDeps });
    expect(testCli).type.not.toBeCallableWith(cli, { deps: () => ({ api: 1 }) });
    testCli(cli, {
      deps: (view) => {
        expect(view.settings.url).type.toBe<string>();
        return createDeps(view);
      },
    });
  });

  test("may fail any typed run with the codes of its Settings and Profiles", async () => {
    const { envelope } = await testCli(cli).run("close", { id: "1" });
    if (!envelope.ok && envelope.error.code === "USER_ACTION_REQUIRED") {
      expect(envelope.error.message).type.toBe<string>();
    }
    if (!envelope.ok && envelope.error.code === "AMBIGUOUS") {
      expect(envelope.error.details.candidates).type.toBe<readonly string[]>();
    }
    if (!envelope.ok && envelope.error.code === "NOT_FOUND") {
      expect(envelope.error.message).type.toBe<string>();
    }
    expect(envelope.meta.profile).type.toBe<string | null | undefined>();
  });

  test("takes profile in the flags of a typed run", () => {
    const { run } = testCli(cli);
    expect(run).type.toBeCallableWith("close", { id: "1" }, { flags: { profile: "live" } });
    expect(run).type.not.toBeCallableWith("close", { id: "1" }, { flags: { profile: 1 } });
  });
});
