import { defineCli, defineGroup } from "@aclx/core";
import type { AppDeps } from "./deps.ts";
import { run } from "./contract.ts";
const deps = { load: () => import("./deps.ts") };
const tracker = {
  identity: "tracker",
  name: "ztask",
  deps,
  commands: {
    issue: defineGroup({
      description: "Issues",
      commands: { list: () => import("./list.ts"), create: () => import("./create.ts") },
    }),
  },
};
const studio = {
  identity: "studio",
  name: "yt",
  deps,
  commands: {
    video: defineGroup({
      description: "Videos",
      commands: { upload: () => import("./upload.ts") },
    }),
  },
};
export const issues = defineCli(tracker);
export const videos = defineCli(studio);
declare module "@aclx/core" {
  interface Register {
    cli: typeof issues | typeof videos;
    deps: AppDeps;
  }
}
export async function invoke(signal: AbortSignal): Promise<void> {
  await run(issues, { signal });
}
