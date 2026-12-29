import { describe, expect, test } from "vitest";

import type { NpmEnd } from "../host/host.ts";
import {
  ended,
  freshDirectory,
  installed,
  npm,
  npmFailed,
  SHOP,
  updateCheck,
} from "./tests/setup.ts";

async function failureOf(view: NpmEnd, manifest: Readonly<Record<string, unknown>> = SHOP) {
  const packageRoot = await installed(await freshDirectory(), manifest);
  const asking = npm(view);
  const { envelope, exitCode } = await updateCheck({ npm: asking, packageRoot });
  return { envelope, exitCode, asked: asking.asked };
}

describe("a registry that cannot be reached", () => {
  test.each([
    {
      code: "ECONNREFUSED",
      summary: "FetchError: request to http://127.0.0.1:1/x failed, reason: connect ECONNREFUSED",
      cause: "network",
    },
    {
      code: "ENOTFOUND",
      summary: "request to http://no-such-host.invalid/x failed",
      cause: "network",
    },
    { code: "FETCH_ERROR", summary: "network timeout at: http://127.0.0.1/x", cause: "network" },
    { code: "ERESPONSETIMEOUT", summary: "Response timeout", cause: "timeout" },
    {
      code: "E503",
      summary: "503 Service Unavailable - GET http://127.0.0.1/x",
      cause: "upstream",
    },
    { code: "E429", summary: "429 Too Many Requests - GET http://127.0.0.1/x", cause: "upstream" },
  ])("is UNAVAILABLE for $code, in the words of npm", async ({ code, summary, cause }) => {
    const { envelope, exitCode } = await failureOf(npmFailed(code, summary));

    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: "UNAVAILABLE",
        message: `npm got no answer from the registry: ${summary}`,
        outcome: "not_applied",
        recovery: { strategy: "retry" },
        details: { cause },
      },
    });
    expect(exitCode).toBe(4);
  });
});

describe("a package that the registry does not know", () => {
  test("is NOT_FOUND, and the message says that a private one looks the same", async () => {
    const summary = "Not Found - GET https://registry.npmjs.org/@acme%2fshop - Not found";

    const { envelope, exitCode } = await failureOf(npmFailed("E404", summary));

    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: `The registry does not know the package @acme/shop. A private package looks the same to someone who is not signed in to its registry. npm says: ${summary}`,
        outcome: "not_applied",
        recovery: { strategy: "none" },
      },
    });
    expect(exitCode).toBe(1);
  });

  test("is NOT_FOUND when none of its versions is the latest, for which npm prints nothing", async () => {
    const { envelope } = await failureOf(ended(0, ""));

    expect(envelope).toMatchObject({
      error: {
        code: "NOT_FOUND",
        message: "The registry has no version of @acme/shop that is tagged latest",
        recovery: { strategy: "none" },
      },
    });
  });
});

describe("a CLI that is on no registry", () => {
  test("is NOT_FOUND without a question when its package is private", async () => {
    const { envelope, asked } = await failureOf(ended(0, '"9.9.9"'), { ...SHOP, private: true });

    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: "NOT_FOUND",
        message:
          "The package.json of this CLI says that the package is private, so no registry has a newer version",
        recovery: { strategy: "none" },
      },
    });
    expect(asked).toEqual([]);
  });

  test.each([
    "https://ana:s3cret@npm.acme.example/",
    "https://npm.acme.example/a'b/",
    "file:///s3cret",
  ])(
    "is NOT_FOUND without a question, and never shows the address, when it publishes to %s",
    async (registry) => {
      const { envelope, asked } = await failureOf(ended(0, '"9.9.9"'), {
        ...SHOP,
        publishConfig: { registry },
      });

      expect(envelope).toMatchObject({
        error: {
          code: "NOT_FOUND",
          message: expect.stringMatching(
            /^No registry can be asked\. Expected the registry in the publishConfig of .*package\.json to be /u,
          ) as unknown,
          recovery: { strategy: "none" },
        },
      });
      expect(JSON.stringify(envelope)).not.toContain(registry);
      expect(asked).toEqual([]);
    },
  );

  test("is NOT_FOUND without a question when its package.json has no version", async () => {
    const { envelope, asked } = await failureOf(ended(0, '"9.9.9"'), { name: "@acme/shop" });

    expect(envelope).toMatchObject({
      error: {
        code: "NOT_FOUND",
        message: expect.stringMatching(
          /^No registry can be asked\. Expected a string version in /u,
        ) as unknown,
        recovery: { strategy: "none" },
      },
    });
    expect(asked).toEqual([]);
  });
});

describe("what only a person can put right", () => {
  test("is a Node without npm", async () => {
    const { envelope, exitCode } = await failureOf({ kind: "absent", node: "/opt/node/bin/node" });

    expect(envelope).toMatchObject({
      ok: false,
      error: {
        code: "USER_ACTION_REQUIRED",
        message:
          "This CLI runs on /opt/node/bin/node, which has no npm beside it to ask the registry with. Install a Node.js that comes with npm.",
        recovery: { strategy: "manual" },
      },
    });
    expect(exitCode).toBe(1);
  });

  test.each([
    ["E401", "401 Unauthorized - GET https://npm.acme.example/@acme%2fshop"],
    ["E403", "403 Forbidden - GET https://npm.acme.example/@acme%2fshop"],
    ["ENOTCACHED", "request to https://npm.acme.example/@acme%2fshop failed: cache mode"],
    ["SELF_SIGNED_CERT_IN_CHAIN", "request to https://npm.acme.example failed"],
  ])("is npm's %s, in the words of npm", async (code, summary) => {
    const { envelope } = await failureOf(npmFailed(code, summary));

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: `npm could not ask the registry, and its configuration or sign-in may need a change. npm says: ${summary} (${code})`,
        recovery: { strategy: "manual" },
      },
    });
  });

  test("is an npm that fails before it can write JSON", async () => {
    const stderr = "npm error Workspaces not supported for global packages\n";

    const { envelope } = await failureOf(ended(1, "", stderr));

    expect(envelope).toMatchObject({
      error: {
        code: "USER_ACTION_REQUIRED",
        message: `npm could not ask the registry, and its configuration or sign-in may need a change. npm says: ${stderr.trim()}`,
      },
    });
  });
});

test("an answer that is no version is an INTERNAL failure, never a command", async () => {
  const { envelope } = await failureOf(ended(0, '"1.5.0; rm -rf ~"'));

  expect(envelope).toMatchObject({ ok: false, error: { code: "INTERNAL" } });
});
