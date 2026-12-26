import { expect, test } from "vitest";

import { get, start } from "./client.ts";

test("the status is answered without a token, and with one that no account has", async () => {
  const service = await start();

  const anonymous = await fetch(`${service.url}/status`);
  const unknown = await get(service, "/status", "token-nobody");

  for (const response of [anonymous, unknown]) {
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  }
});

test("the status can meet a fault", async () => {
  const service = await start({
    faults: [{ operation: "getStatus", call: 1, kind: "be-unavailable" }],
  });

  const response = await fetch(`${service.url}/status`);

  expect(response.status).toBe(503);
});
