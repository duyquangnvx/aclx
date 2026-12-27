import { describe, expect, test } from "vitest";

import { ANA, get, start } from "./client.ts";
import {
  browserLink,
  codesFor,
  errorIn,
  parametersOf,
  poll,
  redeem,
  redirectUriOf,
  tokensIn,
} from "./sign-in-client.ts";

function submit(address: string, form: Readonly<Record<string, string>>): Promise<Response> {
  return fetch(address, { method: "POST", body: new URLSearchParams(form), redirect: "manual" });
}

describe("a person in a browser", () => {
  test("opens the link, approves with the token of the account and goes back to the program", async () => {
    const service = await start();
    const link = await browserLink(service);

    const page = await fetch(link, { redirect: "manual" });
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await page.text()).toContain("podyard asks to sign in");
    const answer = await submit(link, { token: ANA, decision: "approve" });

    expect(answer.status).toBe(303);
    const address = answer.headers.get("location") ?? "";
    const tokens = await tokensIn(await redeem(service, address));
    expect((await get(service, "/shows", tokens.access_token)).status).toBe(200);
  });

  test("denies without a token and goes back to the program", async () => {
    const service = await start();

    const answer = await submit(await browserLink(service), { token: "", decision: "deny" });

    const address = answer.headers.get("location") ?? "";
    expect(address.startsWith(redirectUriOf(service))).toBe(true);
    expect(parametersOf(address)).toMatchObject({ error: "access_denied" });
  });

  test("sees the code of the link before it approves on another device", async () => {
    const service = await start();
    const codes = await codesFor(service);

    const page = await fetch(codes.verification_uri_complete);
    expect(await page.text()).toContain(codes.user_code);
    const answer = await submit(codes.verification_uri_complete, {
      user_code: codes.user_code,
      token: ANA,
      decision: "approve",
    });

    expect(answer.status).toBe(303);
    const done = await fetch(answer.headers.get("location") ?? "");
    expect(done.status).toBe(200);
    expect(await done.text()).toContain("go back");
    expect((await poll(service, codes)).status).toBe(200);
  });

  test("types the code in small letters and without the dash, and denies", async () => {
    const service = await start();
    const codes = await codesFor(service);

    const page = await fetch(codes.verification_uri);
    expect(await page.text()).toContain('name="user_code"');
    await submit(codes.verification_uri, {
      user_code: ` ${codes.user_code.replace("-", "").toLowerCase()}`,
      token: "",
      decision: "deny",
    });

    expect(await errorIn(await poll(service, codes))).toBe("access_denied");
  });

  test.each([
    ["an unknown token", { token: "token-nobody", decision: "approve" }, "token"],
    ["no token", { token: "", decision: "approve" }, "token"],
    ["no decision", { token: ANA }, "Approve or Deny"],
  ])("is asked again after %s, and nothing is approved", async (_, form, told) => {
    const service = await start();
    const codes = await codesFor(service);
    const onDevice = { ...form, user_code: codes.user_code };

    const inBrowser = await submit(await browserLink(service), form);
    const onAnother = await submit(codes.verification_uri, onDevice);

    for (const again of [inBrowser, onAnother]) {
      expect(again.status).toBe(400);
      const alert = /<p role="alert">(?<text>[^<]+)<\/p>/u.exec(await again.text());
      expect(alert?.groups?.["text"]).toContain(told);
    }
    expect(await errorIn(await poll(service, codes))).toBe("authorization_pending");
  });

  test("is told that no sign-in waits under a code", async () => {
    const service = await start();

    const answer = await submit(`${service.url}/device`, {
      user_code: "BBBB-BBBB",
      token: ANA,
      decision: "approve",
    });

    expect(answer.status).toBe(400);
    expect(await answer.text()).toContain("No sign-in waits under this code");
  });

  test("sees what the link holds as text, not as part of the page", async () => {
    const service = await start();
    const markup = "\"><script>alert('x')</script>";

    const link = await browserLink(service, { client_id: markup });
    const pages = await Promise.all([
      fetch(link),
      fetch(`${service.url}/device?${new URLSearchParams({ user_code: markup }).toString()}`),
    ]);

    for (const page of pages) expect(await page.text()).not.toContain("<script>");
  });
});
