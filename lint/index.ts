import type { Plugin } from "@oxlint/plugins";

import { hostClock } from "./rules/host-clock.ts";
import { noProcess } from "./rules/no-process.ts";

const plugin: Plugin = {
  meta: { name: "local" },
  rules: { "host-clock": hostClock, "no-process": noProcess },
};

export default plugin;
