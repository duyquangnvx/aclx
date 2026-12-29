import { readdir, readFile } from "node:fs/promises";
import { join, sep } from "node:path";

import { expect, test } from "vitest";

import plugin from "../index.ts";

const CANARY = join(import.meta.dirname, "..", "canary");
const DIRECTIVE = /oxlint-disable-next-line (?<rule>[a-z-]+\/[a-z-]+)/u;

const paths = (await readdir(CANARY, { recursive: true }))
  .filter((path) => path.endsWith(".ts"))
  .map((path) => path.replaceAll(sep, "/"));
const namesARule = (path: string): boolean =>
  path.replace(/(?:\.test)?\.ts$/u, "").includes(".") || path.includes("no-restricted-");
const nameInPath = (rule: string): string => rule.replace("eslint/", "").replace("/", ".");

const canaries = await Promise.all(
  paths.filter(namesARule).map(async (path) => {
    const code = await readFile(join(CANARY, path), "utf8");
    return { path, disabled: DIRECTIVE.exec(code)?.groups?.["rule"] };
  }),
);

test("every canary still disables the rule that its path names", () => {
  const silenced = canaries
    .filter(({ path, disabled }) => !path.includes(nameInPath(disabled ?? "no rule/at all")))
    .map(({ path }) => path);

  expect(
    silenced,
    "A canary breaks its rule on purpose. When the lint calls its disable comment unused, the rule has gone silent: bring the rule back and leave the comment",
  ).toEqual([]);
});

test("every rule of this repo has a canary", () => {
  const disabled = new Set(canaries.map((canary) => canary.disabled));

  expect(Object.keys(plugin.rules).filter((name) => !disabled.has(`local/${name}`))).toEqual([]);
});
