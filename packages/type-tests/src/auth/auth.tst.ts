import {
  type AuthEndpoints,
  type AuthOptions,
  defineCli,
  defineCommand,
  type DepsFactory,
  type HostView,
  next,
  type SignedInView,
} from "@aclx/core";
import { testCli } from "@aclx/core/testing";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

import { cli } from "./app/cli.ts";
import createDeps, { type Api, type AppDeps } from "./app/deps.ts";
import { settings } from "./app/settings.ts";

const commands = { find: async () => import("./app/commands/find.ts") };
const deps = { load: async () => import("./app/deps.ts") };

function createdDeps(): AppDeps {
  return { api: { close: async () => true } };
}

function tokenOnly({ url }: { readonly url: string }): AuthOptions<"token"> {
  return { identify: async (token) => ({ id: url, name: token }) };
}

const auth = {
  server: "url",
  methods: ["token"],
  load: async () => ({ default: tokenOnly }),
} as const;

const plain = { load: async () => ({ default: (): AppDeps => createdDeps() }) };

const signedIn = { name: "x", settings, commands, deps: plain } as const;

const other = async () => ({
  default: (_settings: { readonly region: string }): AuthOptions<"token"> => ({}),
});

const nameless = async () => ({ default: () => ({ identify: async () => ({ id: "1" }) }) });

const client = { clientId: "x", scopes: [] } as const;

const withIssuer = async () => ({
  default: ({ url }: { readonly url: string }): AuthOptions<"device"> => ({
    ...client,
    issuer: url,
  }),
});

const withBrowser = async () => ({
  default: ({ url }: { readonly url: string }): AuthOptions<"browser"> => ({
    ...client,
    issuer: url,
  }),
});

const withoutServer = async () => ({ default: () => client });

const withoutDeviceEndpoint = async () => ({
  default: () => ({ ...client, endpoints: { token: "https://shop.example.com/token" } }),
});

const withoutToken = {
  load: async () => ({ default: (_view: HostView<typeof settings>): AppDeps => createdDeps() }),
};

declare const giveToken: SignedInView<typeof settings>["token"];

describe("the factory's view", () => {
  test("holds token() beside the Settings and the Host", () => {
    expect<SignedInView<typeof settings>["settings"]>().type.toBe<{ url: string }>();
    expect<SignedInView<typeof settings>>().type.toBeAssignableTo<HostView<typeof settings>>();
    expect<HostView<typeof settings>>().type.not.toHaveProperty("token");
  });

  test("gives the token, or another one than the service refused", () => {
    expect(giveToken()).type.toBe<Promise<string>>();
    expect(giveToken({ refused: "access-1" })).type.toBe<Promise<string>>();
    expect(giveToken).type.not.toBeCallableWith("access-1");
    expect(giveToken).type.not.toBeCallableWith({});
    expect<typeof giveToken>().type.toBeAssignableTo<() => Promise<string>>();
  });

  test("types a DepsFactory", () => {
    expect<DepsFactory<never, SignedInView<typeof settings>>>().type.toBeAssignableFrom(createDeps);
    expect<DepsFactory<never, HostView<typeof settings>>>().type.not.toBeAssignableFrom(createDeps);
  });

  test("may be taken without the token", () => {
    expect(defineCli).type.toBeCallableWith({
      name: "x",
      settings,
      auth,
      commands,
      deps: withoutToken,
    });
  });
});

describe("defineCli", () => {
  test("refuses a factory that asks for token() without auth", () => {
    expect(defineCli({ name: "x", settings, commands, deps })).type.toRaiseError(
      "The deps factory asks for token(), which needs defineCli({ auth })",
    );
  });

  test("refuses auth without settings", () => {
    expect(defineCli({ name: "x", auth, commands, deps: plain })).type.toRaiseError(
      "defineCli() expected settings beside auth: a sign-in is for the service that the Settings name",
    );
  });

  test("refuses a server that is no Setting", () => {
    expect(defineCli({ ...signedIn, auth: { ...auth, server: "issuer" } })).type.toRaiseError(
      "auth.server 'issuer' is not a Setting of this CLI",
    );
  });

  test("refuses methods that are missing, empty or unknown", () => {
    const { server, load } = auth;
    expect(defineCli).type.toBeCallableWith({ ...signedIn, auth });
    expect(defineCli).type.not.toBeCallableWith({ ...signedIn, auth: { server, load } });
    expect(defineCli).type.not.toBeCallableWith({
      ...signedIn,
      auth: { server, load, methods: [] },
    });
    expect(defineCli).type.not.toBeCallableWith({
      ...signedIn,
      auth: { server, load, methods: ["sms"] },
    });
  });

  test("refuses a module that asks for other Settings, or gives something else", () => {
    expect(defineCli({ ...signedIn, auth: { ...auth, load: other } })).type.toRaiseError(
      "The auth module asks for other Settings than those defineCli({ settings }) declares",
    );
    expect(defineCli).type.not.toBeCallableWith({
      ...signedIn,
      auth: { ...auth, load: nameless },
    });
  });
});

describe("the auth module", () => {
  test("gives the server and the client for a method that asks a server", () => {
    const device = { ...auth, methods: ["device", "token"] } as const;
    const browser = { ...auth, methods: ["browser", "token"] } as const;
    expect(defineCli).type.toBeCallableWith({
      ...signedIn,
      auth: { ...browser, load: withBrowser },
    });
    expect(
      defineCli({ ...signedIn, auth: { ...browser, load: withoutDeviceEndpoint } }),
    ).type.toRaiseError("The auth module does not return what auth.methods need");
    expect(defineCli).type.toBeCallableWith({ ...signedIn, auth: { ...device, load: withIssuer } });
    expect(defineCli({ ...signedIn, auth: device })).type.toRaiseError(
      "The auth module does not return what auth.methods need",
    );
    expect(defineCli({ ...signedIn, auth: { ...device, load: withoutServer } })).type.toRaiseError(
      "The auth module does not return what auth.methods need",
    );
    expect(
      defineCli({ ...signedIn, auth: { ...device, load: withoutDeviceEndpoint } }),
    ).type.toRaiseError("The auth module does not return what auth.methods need");
  });

  test("needs neither for a token", () => {
    expect<AuthOptions<"token">>().type.toBeAssignableFrom({});
    expect<AuthOptions<"device">>().type.not.toBeAssignableFrom({});
  });

  test("names either an issuer or the endpoints that its methods need", () => {
    const issuer = "https://shop.example.com";
    const token = `${issuer}/token`;
    const endpoints = { token, deviceAuthorization: `${issuer}/device` };
    expect<AuthOptions<"device">>().type.toBeAssignableFrom({ ...client, issuer });
    expect<AuthOptions<"device">>().type.toBeAssignableFrom({ ...client, endpoints });
    expect<AuthOptions<"device">>().type.not.toBeAssignableFrom({ ...client, issuer, endpoints });
    expect<AuthEndpoints<"device">>().type.not.toBeAssignableFrom({ token });
    const browser = { token, authorization: `${issuer}/authorize` };
    expect<AuthOptions<"browser">>().type.toBeAssignableFrom({ ...client, issuer });
    expect<AuthEndpoints<"browser">>().type.toBeAssignableFrom(browser);
    expect<AuthEndpoints<"browser">>().type.not.toBeAssignableFrom(endpoints);
    expect<AuthEndpoints<"browser" | "device">>().type.not.toBeAssignableFrom(browser);
    expect<AuthEndpoints<"browser" | "device">>().type.toBeAssignableFrom({
      ...endpoints,
      ...browser,
    });
  });
});

describe("a command's auth", () => {
  test("may only be false", () => {
    const command = {
      description: "Peek",
      output: z.string(),
      execution: { effect: "read" },
      run: () => "",
    } as const;
    expect(defineCommand).type.toBeCallableWith({ ...command, auth: false });
    expect(defineCommand).type.not.toBeCallableWith({ ...command, auth: true });
  });
});

describe("a CLI with auth", () => {
  test("keeps deps and next() typed, and gives a handler no token", () => {
    defineCommand({
      description: "Peek",
      output: z.string(),
      execution: { effect: "read" },
      run: (args) => {
        expect(args).type.not.toHaveProperty("token");
        expect(args.deps).type.toBe<{ api: Api }>();
        return "";
      },
    });
    expect(next).type.toBeCallableWith("close", { id: "1" });
    expect(next).type.not.toBeCallableWith("close", { id: 1 });
  });

  test("lets testCli run its real factory or another in its place", () => {
    expect(testCli).type.toBeCallableWith(cli, { deps: createDeps });
    expect(testCli).type.toBeCallableWith(cli, { deps: createdDeps });
    expect(testCli).type.not.toBeCallableWith(cli, { deps: () => ({ api: 1 }) });
    testCli(cli, {
      deps: (view) => {
        expect(view.token).type.toBe<() => Promise<string>>();
        return createDeps(view);
      },
    });
  });

  test("may fail any typed run with AUTH_REQUIRED, one with auth: false too", async () => {
    const { envelope } = await testCli(cli).run("status");
    if (!envelope.ok && envelope.error.code === "AUTH_REQUIRED") {
      expect(envelope.error.message).type.toBe<string>();
    }
  });

  test("may fail any typed run with UNAVAILABLE, since a method that waits gives tokens to renew", async () => {
    const { envelope } = await testCli(cli).run("status");
    if (!envelope.ok && envelope.error.code === "UNAVAILABLE") {
      expect(envelope.error.message).type.toBe<string>();
    }
  });
});
