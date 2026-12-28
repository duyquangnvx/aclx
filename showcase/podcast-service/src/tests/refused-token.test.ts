import { describe, expect, test } from "vitest";

import { BEN, createShow, get, start } from "./client.ts";
import { renew, signIn, tokensIn } from "./sign-in-client.ts";

describe("a token that the service refuses before it expires", () => {
  test("is a 401 from that request on, which applies nothing, and a renewal gives another one", async () => {
    const service = await start({
      faults: [{ operation: "createShow", call: 2, kind: "refuse-token" }],
    });
    const first = await signIn(service);
    await createShow(service, undefined, first.access_token);

    const refused = await createShow(service, undefined, first.access_token);
    const later = await get(service, "/shows", first.access_token);
    const second = await tokensIn(await renew(service, first.refresh_token));
    const again = await createShow(service, undefined, second.access_token);

    expect(refused.status).toBe(401);
    expect(refused.headers.get("www-authenticate")).toBe('Bearer error="invalid_token"');
    expect(later.status).toBe(401);
    expect(again.status).toBe(201);
    expect(service.writes()).toHaveLength(2);
  });

  test("can be the renewed one as well", async () => {
    const service = await start({
      faults: [
        { operation: "listShows", call: 1, kind: "refuse-token" },
        { operation: "listShows", call: 2, kind: "refuse-token" },
      ],
    });
    const first = await signIn(service);
    await get(service, "/shows", first.access_token);
    const second = await tokensIn(await renew(service, first.refresh_token));

    const refused = await get(service, "/shows", second.access_token);

    expect(refused.status).toBe(401);
  });

  test("can be the fixed token of an account, and another account goes on", async () => {
    const service = await start({
      faults: [{ operation: "listShows", call: 1, kind: "refuse-token" }],
    });

    const [first, second] = [await get(service, "/shows"), await get(service, "/shows")];
    const other = await get(service, "/shows", BEN);

    expect([first.status, second.status, other.status]).toEqual([401, 401, 200]);
  });
});
