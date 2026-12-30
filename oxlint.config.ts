import { readdirSync } from "node:fs";

import { oxlintConfig } from "@duyquangnvx/repo-check/oxlint";

const foldersIn = (path: string): readonly string[] =>
  readdirSync(new URL(path, import.meta.url), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

const PACKAGES = ["packages", "showcase"].flatMap((parent) =>
  foldersIn(`${parent}/`).map((name) => `${parent}/${name}`),
);

const SHARED_TEST_FILES = "**/src/tests/**";
const TEST_FILES = [SHARED_TEST_FILES, "**/src/modules/*/tests/**", "**/src/**/*.test.ts"];
const CORE = "**/packages/core/src/**";
const CORE_TESTS = ["**/packages/core/src/**/tests/**", "**/packages/core/src/**/*.test.ts"];
const CORE_TESTING = "**/packages/core/src/testing.ts";
const CORE_FAKE_HOST = "**/packages/core/src/modules/testing/fake-host.ts";
const CORE_NPM = "**/packages/core/src/modules/host/npm.ts";
const PODYARD = "**/showcase/podyard/src/**";
const PODCAST_SERVICE = "@aclx/podcast-service";
const inCore = { file: { path: CORE } };

const CORE_MODULES_LOWEST_FIRST = [
  "command-tree",
  "exchange",
  "secrets",
  "host",
  "workspace",
  "envelope",
  "schema",
  "binding",
  "settings",
  "profiles",
  "definition",
  "resources",
  "http-client",
  "skills",
  "update",
  "auth",
  "self",
  "discovery",
  "pipeline",
  "testing",
];

const CORE_ENTRIES = "**/packages/core/src/*.ts";

const CORE_MODULES = foldersIn("packages/core/src/modules/");

const modulesBelow = (name: string): readonly string[] =>
  CORE_MODULES_LOWEST_FIRST.slice(0, Math.max(CORE_MODULES_LOWEST_FIRST.indexOf(name), 0));

const ORDER_OF_CORE_MODULES = CORE_MODULES.map((name) => ({
  from: {
    file: {
      path: ["!(*.test).ts", "!(tests)/**/!(*.test).ts"].map(
        (code) => `**/packages/core/src/modules/${name}/${code}`,
      ),
    },
  },
  disallow: {
    to: {
      file: {
        path: [
          CORE_ENTRIES,
          ...CORE_MODULES.filter(
            (other) => other !== name && !modulesBelow(name).includes(other),
          ).map((other) => `**/packages/core/src/modules/${other}/**`),
        ],
      },
    },
  },
  message:
    "A Module of @aclx/core imports only the Modules below it in CORE_MODULES_LOWEST_FIRST in oxlint.config.ts, types included, and no entry of the package, which exports them all, so that no two need each other. Move what both need into the lower one, or the code that needs both into the higher one. Give a new Module its place in that list.",
}));

export default oxlintConfig({
  policies: [
    {
      disallow: { to: { file: { path: SHARED_TEST_FILES } } },
      message:
        "Only tests import src/tests/, so that no test code ships. Move what this code needs into the Module that owns it.",
    },
    {
      from: { file: { path: TEST_FILES } },
      allow: { to: { file: { path: SHARED_TEST_FILES } } },
    },
    ...PACKAGES.map((folder) => ({
      from: { file: { path: `**/${folder}/**` } },
      disallow: {
        to: {
          file: {
            path: PACKAGES.filter((other) => other !== folder).map((other) => `**/${other}/**`),
          },
        },
      },
      message:
        "A package reaches another one only by its name, through the exports in its package.json, as an app outside this repo would. Export what this code needs there, or do without it.",
    })),
    {
      from: { file: { path: PODYARD } },
      disallow: { dependency: { source: PODCAST_SERVICE } },
      message:
        "podyard knows its server only through HTTP, as any CLI does, types included. Describe what a reply holds with a schema in the command that reads it.",
    },
    {
      from: { file: { path: TEST_FILES } },
      allow: { dependency: { source: PODCAST_SERVICE } },
    },
    ...ORDER_OF_CORE_MODULES,
    {
      from: { file: { path: "**/packages/core/src/modules/definition/{deps,register}.ts" } },
      allow: {
        to: { file: { path: "**/packages/core/src/index.ts" } },
        dependency: { kind: "type", specifiers: ["Register"] },
      },
    },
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
      from: inCore,
      disallow: {
        to: { module: { origin: "core", source: ["fs", "node:fs"] } },
        dependency: { nodeKind: "dynamic-import" },
      },
      message:
        "What import() loads is hidden from the rule on functions of node:fs that can write to stdout by its file descriptor (ADR 0001). Import what this code needs by name.",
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
  jsPlugins: ["./lint/index.ts"],
  ignorePatterns: ["showcase/authoring-trial/*/project/**"],
  overrides: [
    { files: ["**/src/**"], rules: { "local/no-process": "error" } },
    {
      files: [CORE],
      rules: {
        "local/host-clock": "error",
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
      rules: {
        "local/host-clock": "off",
        "no-restricted-properties": "off",
        "no-restricted-imports": "off",
      },
    },
  ],
});
