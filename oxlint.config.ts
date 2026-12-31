import { readdirSync } from "node:fs";

import { defineConfig } from "oxlint";

const MAX_LINES = 500;

const LICENSE = "([^]*\\n)?[\\s*!]*(SPDX-License-Identifier:|Copyright (\\([cC]\\)|©|\\d{4}))";
const TOOL_COMMENTS = [
  "(oxlint|eslint)-(disable|enable)\\b",
  "(oxfmt|prettier)-ignore\\b",
  "(v8|c8|istanbul) ignore\\b",
  "@ts-expect-error",
  "/\\s*<reference ",
];

const OUTSIDE_HOST =
  "Only the Host adapter, src/modules/host/, touches process (argv, env, standard streams, working directory, exit code), so every Run can run on the fake Host that testCli builds. Take what this code needs from the Host it is given.";
const OUTSIDE_SKILLS =
  "Only the skills Module, src/modules/skills/, imports yaml, and only dynamically, so the discovery fast path and every Run outside self skills load no YAML parser. Move the YAML handling into the skills Module.";
const OWNERS = [
  { owner: "host", name: "process", message: OUTSIDE_HOST },
  { owner: "skills", name: "yaml", message: OUTSIDE_SKILLS },
];

const GLOBAL_OBJECT =
  "Name the global itself, so that the rules on process and its exit see what this code uses.";
const GLOBAL_OBJECTS = ["globalThis", "global"].map((name) => ({ name, message: GLOBAL_OBJECT }));

const OUTPUT =
  "Stdout carries only the Envelope (ADR 0001). A handler returns its data and tells the caller anything else with `warn`; other code writes through the Host it is given, src/modules/host/.";
const CONSOLE = { name: "console", message: OUTPUT };

const EXIT =
  "Never call process.exit: it ends the process before stdout and stderr have flushed. Set the exit code through the Host, which sets process.exitCode.";
const EXIT_UNDER_ANY_NAME = [
  "MemberExpression[object.name='process']:matches([property.name='exit'], [property.value='exit'])",
  "CallExpression[callee.object.name!='process']:matches([callee.property.name='exit'], [callee.property.value='exit'])",
  "VariableDeclarator[init.name='process'] > ObjectPattern > Property[key.name='exit']",
  "ImportDeclaration[source.value=/^(node:)?process$/] > ImportSpecifier[imported.name='exit']",
  "ExportNamedDeclaration[source.value=/^(node:)?process$/] > ExportSpecifier[local.name='exit']",
].map((selector) => ({ selector, message: EXIT }));

const CLOCK =
  "The clock belongs to the Host, src/modules/host/, so that a test can set it (ADR 0014). Take the time from the Host this code is given; `new Date(time)` with that time is fine.";
const DATE_OF_NOW = [
  "NewExpression[callee.name='Date'][arguments.length=0]",
  "CallExpression[callee.name='Date']",
].map((selector) => ({ selector, message: CLOCK }));

const REAL_FILE_NAME =
  "Import a file by its real name, such as ./x.ts, which `tsc` rewrites when it emits.";
const IMPORTS_BY_EMITTED_NAME = [{ regex: "^\\.{1,2}/.*\\.[cm]?jsx?$", message: REAL_FILE_NAME }];

const MODULE_INTERNALS = { element: { type: "module", fileInternalPath: "*/**" } };
const TESTS_OF_A_MODULE = { file: { categories: "test" } };
const moduleNamed = (name: string) => ({ element: { type: "module", captured: { name } } });

const ownerPolicies = OWNERS.flatMap(({ owner, name, message }) => {
  const dependency = {
    source: [name, `node:${name}`].flatMap((source) => [source, `${source}/**`]),
  };
  return [
    { from: { file: { path: "**/src/**" } }, disallow: { dependency }, message },
    { from: moduleNamed(owner), allow: { dependency } },
  ];
});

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
const OWN_PACKAGES = ["@aclx/*", "@aclx/*/**"];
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

export default defineConfig({
  plugins: ["typescript", "unicorn", "oxc", "import", "vitest", "node"],
  jsPlugins: [
    "eslint-plugin-boundaries",
    "eslint-plugin-no-comments",
    { name: "eslint-js", specifier: "oxlint-plugin-eslint" },
  ],
  ignorePatterns: ["showcase/authoring-trial/*/project/**"],
  categories: { correctness: "error", suspicious: "error" },
  options: { typeAware: true, reportUnusedDisableDirectives: "error" },
  settings: {
    "import/resolver": {
      typescript: {
        project: ["tsconfig.json", "{packages,showcase}/*/tsconfig.json"],
        noWarnOnMultipleProjects: true,
      },
      "eslint-import-resolver-typescript": { project: "tsconfig.json" },
    },
    "boundaries/elements": [
      {
        type: "module",
        pattern: "**/src/modules/*",
        capture: ["path", "name"],
        partialMatch: false,
      },
    ],
    "boundaries/files": [
      {
        pattern: ["**/src/modules/*/tests/**", "**/src/modules/**/*.test.{ts,tsx}"],
        category: "test",
      },
      { pattern: "**", category: "code" },
    ],
  },
  rules: {
    "no-comments/disallowComments": [
      "error",
      { allow: ["\\*", "/usr/bin/env", LICENSE, ...TOOL_COMMENTS] },
    ],
    "no-restricted-imports": ["error", { patterns: IMPORTS_BY_EMITTED_NAME }],
    "no-restricted-globals": ["error", CONSOLE],
    "max-lines": ["error", { max: MAX_LINES }],
    "no-empty": ["error", { allowEmptyCatch: false }],
    "preserve-caught-error": ["error", { requireCatchParameter: true }],
    "typescript/ban-ts-comment": [
      "error",
      { "ts-expect-error": "allow-with-description", "ts-ignore": true },
    ],
    /** It refuses an exhaustive `switch`; `noImplicitReturns` of `tsc` reports a missing return. */
    "typescript/consistent-return": "off",
    "typescript/no-explicit-any": "error",
    "typescript/no-floating-promises": "error",
    "typescript/no-unnecessary-type-parameters": "error",
    "typescript/no-unsafe-argument": "error",
    "typescript/no-unsafe-assignment": "error",
    "typescript/no-unsafe-call": "error",
    "typescript/no-unsafe-member-access": "error",
    "typescript/no-unsafe-return": "error",
    "typescript/only-throw-error": "error",
    "typescript/switch-exhaustiveness-check": "error",
    "unicorn/no-abusive-eslint-disable": "error",
    "vitest/no-disabled-tests": "error",
    "vitest/no-focused-tests": "error",
    "boundaries/dependencies": [
      "error",
      {
        default: "allow",
        checkInternals: true,
        checkAllOrigins: true,
        policies: [
          {
            disallow: { to: MODULE_INTERNALS },
            message:
              "Import the {{to.element.captured.name}} Module only through an Entry point, a file at src/modules/{{to.element.captured.name}}/; its subfolders are private. Export what callers need from an Entry point.",
          },
          { allow: { dependency: { relationship: { to: "internal" } } } },
          {
            disallow: { to: TESTS_OF_A_MODULE },
            message:
              "Only tests import a tests/ folder. Move what this code needs into the Module's lib/ and export it from an Entry point.",
          },
          {
            from: TESTS_OF_A_MODULE,
            disallow: { to: MODULE_INTERNALS },
            message:
              "Tests import only Entry points, the files at a Module's root, of any Module and their own Module's tests/ fixtures; lib/ and other Modules' tests/ are private. Test through the Entry point callers use.",
          },
          {
            from: TESTS_OF_A_MODULE,
            allow: {
              to: {
                element: {
                  type: "module",
                  captured: { name: "{{from.element.captured.name}}" },
                  fileInternalPath: "tests/**",
                },
              },
            },
          },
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
                  path: PACKAGES.filter((other) => other !== folder).map(
                    (other) => `**/${other}/**`,
                  ),
                },
              },
            },
            message:
              "A package reaches another one only by its name, through the exports in its package.json, as an app outside this repo would. Export what this code needs there, or do without it.",
          })),
          { allow: { dependency: { source: OWN_PACKAGES } } },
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
            disallow: [
              { to: { module: { origin: "external" } } },
              { dependency: { source: OWN_PACKAGES } },
            ],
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
          ...ownerPolicies,
        ],
      },
    ],
  },
  overrides: [
    { files: ["**/src/modules/**"], rules: { "import/no-cycle": "error" } },
    {
      files: ["**/src/**"],
      rules: {
        "no-restricted-globals": [
          "error",
          CONSOLE,
          { name: "process", message: OUTSIDE_HOST },
          ...GLOBAL_OBJECTS,
        ],
        "eslint-js/no-restricted-syntax": ["error", ...EXIT_UNDER_ANY_NAME],
      },
    },
    {
      files: ["**/src/modules/host/**"],
      rules: { "no-console": "error", "no-restricted-globals": ["error", ...GLOBAL_OBJECTS] },
    },
    {
      files: [CORE],
      rules: {
        "eslint-js/no-restricted-syntax": ["error", ...EXIT_UNDER_ANY_NAME, ...DATE_OF_NOW],
        "no-restricted-properties": ["error", { object: "Date", property: "now", message: CLOCK }],
        "no-restricted-imports": [
          "error",
          {
            patterns: IMPORTS_BY_EMITTED_NAME,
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
        "eslint-js/no-restricted-syntax": ["error", ...EXIT_UNDER_ANY_NAME],
        "no-restricted-properties": "off",
        "no-restricted-imports": ["error", { patterns: IMPORTS_BY_EMITTED_NAME }],
      },
    },
  ],
});
