import { defineConfig, type OxlintConfig } from "oxlint";

import checked from "./oxlint.config.ts";

const config: OxlintConfig = checked;

/** The comment rule's fixer deletes comments, and `--allow` does not switch off a plugin's rule. */
export default defineConfig({
  ...config,
  options: { ...config.options, reportUnusedDisableDirectives: "off" },
  overrides: [
    ...(config.overrides ?? []),
    { files: ["**"], rules: { "no-comments/disallowComments": "off" } },
  ],
});
