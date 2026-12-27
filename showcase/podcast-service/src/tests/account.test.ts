import { expect, test } from "vitest";

import { ANA, BEN, get, problemIn, start } from "./client.ts";

const EMPTY = { senderEmailVerified: true, shows: [], episodes: [] };

test("the account is the one whose token was sent", async () => {
  const service = await start({
    accounts: [
      { ...EMPTY, token: ANA, id: "account_ana", name: "Ana" },
      { ...EMPTY, token: BEN },
    ],
  });

  const ana = await get(service, "/account", ANA);
  const ben = await get(service, "/account", BEN);

  expect(await ana.json()).toEqual({ id: "account_ana", name: "Ana" });
  expect(await ben.json()).toEqual({ id: "account_2", name: "Account 2" });
});

test("the account needs a token that the service knows", async () => {
  const service = await start();

  const response = await get(service, "/account", "token-nobody");

  expect(response.status).toBe(401);
  expect(await problemIn(response)).toMatchObject({ status: 401 });
});
