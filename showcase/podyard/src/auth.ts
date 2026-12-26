import type { AuthOptions, SettingsOf } from "@aclx/core";
import { z } from "zod";

import { jsonReply } from "./modules/service-client/json.ts";
import { createServiceClient } from "./modules/service-client/service-client.ts";
import type { settings } from "./settings.ts";

const accountSchema = z.object({ id: z.string(), name: z.string() });

/** Signs in at the Podcast service itself, which also says whose account a token is for. */
export default function createAuth({
  url,
  timeoutMs,
}: SettingsOf<typeof settings>): AuthOptions<"browser" | "device" | "token"> {
  return {
    issuer: url.replace(/\/$/v, ""),
    clientId: "podyard",
    scopes: ["shows"],
    identify: async (token, signal) => {
      const service = createServiceClient({ url, timeoutMs, signal, token: async () => token });
      const answered = await service.read({ path: ["account"], reply: jsonReply(accountSchema) });
      if (answered.ok) return answered.value;
      throw new Error(`The Podcast service did not name the account: ${answered.reason}`);
    },
  };
}
