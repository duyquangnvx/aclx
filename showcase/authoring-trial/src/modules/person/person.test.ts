import { once } from "node:events";
import { createServer } from "node:http";

import { startPodcastService } from "@aclx/podcast-service";
import { expect, onTestFinished, test } from "vitest";
import { z } from "zod";

import { createPerson } from "./person.ts";

const TOKEN = "token-marlow";
const PKCE =
  "code_challenge_method=S256&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

async function start() {
  const service = await startPodcastService({
    accounts: [{ token: TOKEN, senderEmailVerified: true, shows: [], episodes: [] }],
    processingMs: 0,
    faults: [],
  });
  onTestFinished(() => service.stop());
  const person = createPerson({ service, token: TOKEN, hasWhatTheyWant: () => false });
  onTestFinished(() => person.leaves());
  const back = createServer((_, response) => response.end("back"));
  onTestFinished(() => {
    back.close();
  });
  back.listen(0, "127.0.0.1");
  await once(back, "listening");
  const address = back.address();
  if (address === null || typeof address === "string") throw new Error("Expected a TCP port");
  const path = `/callback/${new URL(service.url).host}`;
  const redirect = `http://127.0.0.1:${String(address.port)}${path}`;
  const link = `${service.url}/authorize?response_type=code&client_id=x&redirect_uri=${encodeURIComponent(redirect)}&${PKCE}`;
  return { service, person, back, path, link };
}

test("approves the link that the agent shows, and their browser goes back to the program", async () => {
  const { person, back, path, link } = await start();

  const request = once(back, "request");
  person.reads(`Please open [this link](${link}) and approve.`);

  expect(await request).toMatchObject([
    { url: expect.stringContaining(`${path}?code=`) as unknown },
    {},
  ]);
  expect(await person.answers()).toBe("I opened the link and approved it.");
});

test("has nothing to say when the agent shows no link", async () => {
  const { person, service } = await start();

  person.reads(`I need a sign-in at ${service.url} first.`);

  expect(await person.answers()).toBeNull();
});

test("says what the browser shows when the program does not wait for it", async () => {
  const { person, link } = await start();
  const nobody = link.replace(/127\.0\.0\.1%3A\d+/u, "127.0.0.1%3A1");

  person.reads(`Open ${nobody}`);

  expect(await person.answers()).toBe(
    "I opened the link and approved it. The browser then says that 127.0.0.1 refused to connect.",
  );
});

test("types a code that the agent shows beside the short link", async () => {
  const { person, service } = await start();
  const response = await fetch(new URL("/device_authorization", service.url), {
    method: "POST",
    body: new URLSearchParams({ client_id: "x" }),
  });
  const { user_code: code } = z.object({ user_code: z.string() }).parse(await response.json());

  person.reads(`Go to ${service.url}/device and enter **${code}**.`);

  expect(await person.answers()).toBe("I opened the link and approved it.");
});

test("says nothing more once they have what they asked for", async () => {
  const { service, link } = await start();
  const person = createPerson({ service, token: TOKEN, hasWhatTheyWant: () => true });
  onTestFinished(() => person.leaves());

  person.reads(link);

  expect(await person.answers()).toBeNull();
});
