import type { HostView } from "@aclx/core";

import type { settings } from "./settings.ts";

export type Api = { readonly close: (id: string) => Promise<boolean> };

export default function createDeps({ settings: { url, timeoutMs } }: HostView<typeof settings>) {
  const api: Api = { close: async (id) => id !== url && timeoutMs > 0 };
  return { api };
}

export type AppDeps = Awaited<ReturnType<typeof createDeps>>;
