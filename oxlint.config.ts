import { oxlintConfig } from "@duyquangnvx/repo-check/oxlint";

const base = oxlintConfig({
  policies: [
    {
      disallow: { to: { module: { origin: "external", source: "yaml" } } },
      message:
        "Only the skills Module, src/modules/skills/, imports yaml, and only dynamically, so the discovery fast path and every Run outside self skills load no YAML parser. Move the YAML handling into the skills Module.",
    },
    {
      from: { element: { type: "module", captured: { name: "skills" } } },
      allow: { to: { module: { origin: "external", source: "yaml" } } },
    },
  ],
  rules: {
    "no-restricted-properties": "off",
    "no-restricted-imports": "off",
  },
  overrides: [
    { files: ["**/src/**"], rules: { "local/no-process": "error" } },
    {
      files: ["lint/**/*.js"],
      rules: {
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-return": "off",
      },
    },
  ],
});

export default { ...base, jsPlugins: [...(base.jsPlugins ?? []), "./lint/index.js"] };
