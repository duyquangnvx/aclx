import type { AuthOptions, SettingsOf } from "@aclx/core";
import { z } from "zod";

import { jsonReply } from "./modules/service-client/json.ts";
import { createServiceClient } from "./modules/service-client/service-client.ts";
import type { settings } from "./settings.ts";

const accountSchema = z.object({ id: z.string(), name: z.string() });

/** Says whose account a token is for, by asking the Podcast service. */
export default function createAuth({ url, timeoutMs }: SettingsOf<typeof settings>): AuthOptions {
  return {
    identify: async (token, signal) => {
      const service = createServiceClient({ url, timeoutMs, signal, token: async () => token });
      const answered = await service.read({ path: ["account"], reply: jsonReply(accountSchema) });
      if (answered.ok) return answered.value;
      throw new Error(`The Podcast service did not name the account: ${answered.reason}`);
    },
  };
}
