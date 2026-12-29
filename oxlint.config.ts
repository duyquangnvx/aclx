import { oxlintConfig } from "@duyquangnvx/repo-check/oxlint";

const CORE = "**/packages/core/src/**";
const CORE_TESTS = ["**/packages/core/src/**/tests/**", "**/packages/core/src/**/*.test.ts"];
const CORE_TESTING = "**/packages/core/src/testing.ts";
const CORE_FAKE_HOST = "**/packages/core/src/modules/testing/fake-host.ts";
const CORE_NPM = "**/packages/core/src/modules/host/npm.ts";
const inCore = { file: { path: CORE } };

const base = oxlintConfig({
  policies: [
    {
      from: inCore,
      disallow: { to: { module: { origin: "external" } } },
      message:
        "@aclx/core takes no runtime dependency but zod and yaml, because every CLI built on it would install one more (ADR 0015). Write what this code needs in the Module that needs it.",
    },
    {
      from: inCore,
      allow: { to: { module: { origin: "external", source: "zod" } } },
    },
    {
      from: inCore,
      disallow: { to: { element: { type: "module", captured: { name: "testing" } } } },
      message:
        "Only @aclx/core/testing, src/testing.ts, reaches the testing Module, so that no CLI loads the test harness. Move what this code needs into the Module that owns it.",
    },
    {
      from: inCore,
      disallow: { to: { file: { path: CORE_TESTING } } },
      message:
        "No other code of @aclx/core imports its testing entry, src/testing.ts, so that no CLI loads the test harness. Move what this code needs into the Module that owns it.",
    },
    {
      from: { file: { path: [CORE_TESTING, "**/src/modules/testing/**"] } },
      allow: { to: { element: { type: "module", captured: { name: "testing" } } } },
    },
    {
      from: inCore,
      disallow: {
        to: { module: { origin: "core", source: ["child_process", "node:child_process"] } },
      },
      message:
        "@aclx/core starts no other program but npm, git included, and npm only through the Host (ADR 0015). Read what this code needs from the file system through the Module that owns it.",
    },
    {
      from: { file: { path: CORE_NPM } },
      allow: { to: { module: { origin: "core", source: "node:child_process" } } },
    },
    {
      from: inCore,
      disallow: { to: { module: { origin: "core", source: ["module", "node:module"] } } },
      message:
        "What createRequire loads is hidden from the other policies here. Load it with import.",
    },
    {
      from: { file: { path: CORE_TESTS } },
      allow: {
        to: [
          { module: { origin: ["external", "core"] } },
          { file: { path: [CORE_TESTING, CORE_FAKE_HOST] } },
        ],
      },
    },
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
    // local/no-process covers more under src/, and these two name an env Module where aclx has the Host (ADR 0016).
    "no-restricted-properties": "off",
    "no-restricted-imports": "off",
    "unicorn/no-abusive-eslint-disable": "error",
  },
  overrides: [
    { files: ["**/src/**"], rules: { "local/no-process": "error" } },
    {
      files: [CORE],
      rules: {
        "no-restricted-properties": [
          "error",
          {
            object: "Date",
            property: "now",
            message:
              "The clock belongs to the Host, src/modules/host/, so that a test can set it (ADR 0014). Take the time from the Host this code is given.",
          },
        ],
        "no-restricted-imports": [
          "error",
          {
            paths: ["fs", "node:fs"].map((name) => ({
              name,
              importNames: [
                "default",
                "appendFile",
                "appendFileSync",
                "createWriteStream",
                "write",
                "writeFile",
                "writeFileSync",
                "writeSync",
                "writev",
                "writevSync",
              ],
              message:
                "These can write to stdout by its file descriptor, past the Envelope (ADR 0001). Write output through the Host, and files through the workspace Module or node:fs/promises.",
            })),
          },
        ],
      },
    },
    {
      files: ["**/packages/core/src/modules/host/**", ...CORE_TESTS],
      rules: { "no-restricted-properties": "off", "no-restricted-imports": "off" },
    },
    {
      // Oxlint ships no types for the rule API, so the rule context is `any` here.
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

export default {
  ...base,
  jsPlugins: [...(base.jsPlugins ?? []), "./lint/index.js"],
  ignorePatterns: [...(base.ignorePatterns ?? []), "showcase/authoring-trial/*/project/**"],
};
