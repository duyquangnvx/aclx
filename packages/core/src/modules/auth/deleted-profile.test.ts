import { expect, test } from "vitest";

import { browserCli, linkIn, visit } from "./tests/browser.ts";
import {
  deviceClient,
  FINISH,
  LOGIN,
  signedInClient,
  startProvider,
  until,
} from "./tests/provider.ts";

const DELETE = ["self", "profile", "delete", "live", "--yes"];

const LONG_ENOUGH_FOR_ANOTHER_CALL_MS = 500;

test.each([
  { gives: "a token", args: ["--token-file", "-"], stdin: "given-Zq1s" },
  { gives: "a link for the browser", args: ["--method", "browser"], stdin: "" },
  { gives: "a link for a device", args: ["--method", "device"], stdin: "" },
])("login that gives $gives while its Profile is deleted is NOT_FOUND", async ({ args, stdin }) => {
  const revocation = { status: 200, body: {}, afterMs: LONG_ENOUGH_FOR_ANOTHER_CALL_MS };
  const provider = await startProvider({ revocation });
  const client = await deviceClient(provider, browserCli());
  const link = linkIn(await client.run(LOGIN));
  await Promise.all([client.run(FINISH), visit(provider.allow(link))]);

  const deleting = client.run(DELETE);
  await until(() => provider.received.some(({ path }) => path === "/revoke"));
  const login = await client.run([...LOGIN, "--profile", "live", ...args], { stdin });

  expect((await deleting).envelope).toMatchObject({ ok: true });
  expect(login.envelope).toMatchObject({
    error: {
      code: "NOT_FOUND",
      outcome: "not_applied",
      message: expect.stringContaining("No Profile is called 'live'") as unknown,
    },
  });
  await client.run(["self", "profile", "set", "live", "--url", provider.url]);
  const { envelope } = await client.run(["self", "profile", "show"]);
  expect(envelope).toMatchObject({ data: { signIn: { source: null, account: null } } });
  expect((await client.run(FINISH)).envelope).toMatchObject({
    error: {
      code: "AUTH_REQUIRED",
      message: expect.stringContaining("No sign-in was started") as unknown,
    },
  });
});

test("of two deletes of one Profile at once, the second is NOT_FOUND and asks the server nothing", async () => {
  const revocation = { status: 200, body: {}, afterMs: LONG_ENOUGH_FOR_ANOTHER_CALL_MS };
  const provider = await startProvider({ revocation });
  const client = await signedInClient(provider);
  const revocations = (): number =>
    provider.received.filter(({ path }) => path === "/revoke").length;

  const first = client.run(DELETE);
  await until(() => revocations() === 1);
  const second = await client.run(DELETE);

  expect((await first).envelope).toMatchObject({ ok: true });
  expect(second.envelope).toMatchObject({
    error: { code: "NOT_FOUND", outcome: "not_applied" },
    meta: { warnings: [] },
  });
  expect(revocations()).toBe(1);
});
