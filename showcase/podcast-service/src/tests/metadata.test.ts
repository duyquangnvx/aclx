import { describe, expect, test } from "vitest";

import { start } from "./client.ts";

describe("the metadata of the authorization server", () => {
  test("names the address it was asked at as its issuer, and every endpoint under it", async () => {
    const { url } = await start();

    const response = await fetch(`${url}/.well-known/oauth-authorization-server`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.json()).toEqual({
      issuer: url,
      authorization_endpoint: `${url}/authorize`,
      token_endpoint: `${url}/token`,
      device_authorization_endpoint: `${url}/device_authorization`,
      revocation_endpoint: `${url}/revoke`,
      scopes_supported: ["shows"],
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: [
        "authorization_code",
        "refresh_token",
        "urn:ietf:params:oauth:grant-type:device_code",
      ],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    });
  });

  test("follows another name of the same address", async () => {
    const { url } = await start();
    const byName = url.replace("127.0.0.1", "localhost");

    const response = await fetch(`${byName}/.well-known/oauth-authorization-server`);

    expect(await response.json()).toMatchObject({
      issuer: byName,
      token_endpoint: `${byName}/token`,
    });
  });
});
