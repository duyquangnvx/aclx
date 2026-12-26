import type { AuthOptions, SettingsOf } from "@aclx/core";

import type { settings } from "./settings.ts";

type Options = AuthOptions<"device" | "token">;

export default function createAuth({ url }: SettingsOf<typeof settings>): Options {
  return {
    issuer: url,
    clientId: "tracker",
    scopes: [],
    identify: async (token) => ({ id: url, name: token }),
  };
}
