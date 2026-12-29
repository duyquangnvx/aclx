import type { Plugin } from "@oxlint/plugins";

import { noProcess } from "./rules/no-process.ts";

const plugin: Plugin = {
  meta: { name: "local" },
  rules: { "no-process": noProcess },
};

export default plugin;
