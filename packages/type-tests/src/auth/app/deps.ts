import type { SignedInView } from "@aclx/core";

import type { settings } from "./settings.ts";

export type Api = { readonly close: (id: string) => Promise<boolean> };

export default function createDeps({ settings: { url }, token }: SignedInView<typeof settings>) {
  const api: Api = { close: async (id) => `${url}${id}` !== (await token()) };
  return { api };
}

export type AppDeps = Awaited<ReturnType<typeof createDeps>>;
