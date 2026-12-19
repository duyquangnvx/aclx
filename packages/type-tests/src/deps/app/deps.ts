import { fail, type HostView } from "@aclx/core";

export type Api = { readonly close: (id: string) => Promise<boolean> };

export default function createDeps({ env }: HostView) {
  const token = env["TOKEN"];
  if (token === undefined) return fail("AUTH_REQUIRED");
  const api: Api = { close: async (id) => id !== "" && token !== "" };
  return { api, region: "eu" as const };
}

export type AppDeps = Awaited<ReturnType<typeof createDeps>>;
