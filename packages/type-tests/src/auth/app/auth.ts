import type { AuthOptions, SettingsOf } from "@aclx/core";

import type { settings } from "./settings.ts";

export default function createAuth({ url }: SettingsOf<typeof settings>): AuthOptions<"token"> {
  return { identify: async (token) => ({ id: url, name: token }) };
}
