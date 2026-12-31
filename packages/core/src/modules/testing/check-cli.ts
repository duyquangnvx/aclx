import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { z } from "zod";

import {
  bashLine,
  bindUnresolved,
  readArgv,
  type Offers,
  parseWire,
  renderInput,
} from "../binding/binding.ts";
import { joined } from "../command-tree/resolve.ts";
import { type CommandLoader, type Commands, isGroup } from "../command-tree/tree.ts";
import { type Cli, type Example, type LoadedCommand, loadedCommand } from "../definition/define.ts";
import type { InputPairChecks } from "../definition/input-export.ts";
import type { Warning } from "../envelope/envelope.ts";
import { runnerPackageRoot } from "../host/package-root.ts";
import { watchStrayOutput } from "../host/stray-output.ts";
import { runPipeline } from "../pipeline/run-pipeline.ts";
import { readNpmPackage } from "../resources/npm-package.ts";
import { missingShippedResources } from "../resources/shipped-resources.ts";
import { withoutAsyncParse } from "../schema/async-parse.ts";
import { type SkillFault, skillFaults } from "../skills/check-sources.ts";
import { createFakeHost, FIXED_TIME } from "./fake-host.ts";

/** One thing `checkCli` found wrong: where (a Command path, "" for the CLI itself, and an Example's index), what, and the value thrown when there was one. */
export type CliProblem = {
  readonly path: string;
  readonly example?: number;
  readonly message: string;
  readonly thrown?: unknown;
};

export type CheckOptions = {
  readonly packageRoot?: string;
};

type Checking = {
  readonly cli: Cli;
  readonly packageRoot: string | null;
  readonly scratch: string;
};

type Checked = { readonly problems: readonly CliProblem[]; readonly loaded: boolean };

type Discovered =
  | { readonly ok: true; readonly warnings: readonly Warning[] }
  | { readonly ok: false; readonly message: string; readonly thrown?: unknown };

const NO_OFFERS: Offers = {
  dryRun: false,
  idempotencyKey: false,
  output: false,
  value: false,
  fields: false,
  paging: false,
  profile: "no-settings",
};

const CHECK_PREFIX = "aclx-check-";
const ISSUE_SEPARATOR = "; ";
const SHIPPED_WARNING = "MISSING_RESOURCE";

function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}

function problem(path: string, message: string, thrown?: unknown): CliProblem {
  return thrown === undefined ? { path, message } : { path, message, thrown };
}

async function discovered(checking: Checking, argv: readonly string[]): Promise<Discovered> {
  const { scratch } = checking;
  const host = createFakeHost({
    argv,
    packageRoot: checking.packageRoot,
    nextSequence: () => 0,
    stdin: "",
    cwd: scratch,
    tmpdir: scratch,
    home: join(scratch, "home"),
    env: {},
    now: FIXED_TIME,
    tty: false,
  });
  const report = await runPipeline(checking.cli, host);
  const { envelope } = report;
  if (host.exitCode() === 0) return { ok: true, warnings: envelope?.meta.warnings ?? [] };
  const message = envelope?.ok === false ? envelope.error.message : host.stderrText();
  return "thrown" in report
    ? { ok: false, message: messageOf(report.thrown), thrown: report.thrown }
    : { ok: false, message };
}

function strayProblems(path: string, stray: Error | null): readonly CliProblem[] {
  return stray === null ? [] : [problem(path, stray.message, stray)];
}

async function describedProblems(checking: Checking, path: string): Promise<CliProblem[]> {
  const words = path === "" ? [] : path.split(" ");
  const problems: CliProblem[] = [];
  for (const flag of ["--help", "--schema"]) {
    const answer = await discovered(checking, [...words, flag]);
    if (!answer.ok)
      problems.push(problem(path, `${flag} failed: ${answer.message}`, answer.thrown));
  }
  return problems;
}

function issuesText(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`,
    )
    .join(ISSUE_SEPARATOR);
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function withoutUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUndefined);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, withoutUndefined(item)]),
  );
}

async function exampleProblem(
  checking: Checking,
  path: string,
  command: LoadedCommand,
  example: Example,
): Promise<{ readonly message: string; readonly thrown?: unknown } | null> {
  const shape = command.input ?? {};
  let parsed: ReturnType<typeof parseWire>;
  try {
    parsed = parseWire(shape, example.input);
  } catch (caught) {
    const thrown = withoutAsyncParse(caught);
    return { message: `Its input schema threw: ${messageOf(thrown)}`, thrown };
  }
  if (!parsed.success) {
    return { message: `Its input does not pass the input schema: ${issuesText(parsed.error)}` };
  }
  const words = [checking.cli.name, ...path.split(" ")];
  let rendered: ReturnType<typeof renderInput>;
  try {
    rendered = renderInput(shape, command.cli, words, example.input);
  } catch (thrown) {
    return {
      message: `Its input cannot be rendered as a command line: ${messageOf(thrown)}`,
      thrown,
    };
  }
  const line = bashLine(rendered);
  const stdin = new TextEncoder().encode(rendered.stdin ?? "");
  const read = readArgv(command, rendered.argv.slice(words.length), NO_OFFERS);
  const bound = await bindUnresolved(read, {
    cwd: checking.scratch,
    stdin: { bytes: async () => stdin },
  });
  if (!bound.ok) {
    const issues = bound.issues.map((issue) => issue.message).join(ISSUE_SEPARATOR);
    return { message: `It renders as ${line}, which does not bind: ${issues}` };
  }
  if (!isDeepStrictEqual(withoutUndefined(bound.input), withoutUndefined(parsed.data))) {
    return { message: `It renders as ${line}, which binds to a different input` };
  }
  return null;
}

async function checkLeaf(checking: Checking, path: string, load: CommandLoader): Promise<Checked> {
  let module: Awaited<ReturnType<CommandLoader>>;
  let command: LoadedCommand;
  try {
    module = await load();
    command = loadedCommand(path, module.default);
  } catch (thrown) {
    const message = `Its module failed to load: ${messageOf(thrown)}`;
    return { problems: [problem(path, message, thrown)], loaded: false };
  }
  const problems: CliProblem[] = [];
  if (module.input !== command.input) {
    problems.push(
      problem(path, "Its module's input export is not the object it passes to defineCommand"),
    );
  }
  problems.push(...(await describedProblems(checking, path)));
  for (const [index, example] of (command.examples ?? []).entries()) {
    const found = await exampleProblem(checking, path, command, example);
    if (found !== null) problems.push({ path, example: index, ...found });
  }
  return { problems, loaded: true };
}

async function checkBranch(
  checking: Checking,
  path: string,
  commands: Commands,
): Promise<readonly CliProblem[]> {
  const problems: CliProblem[] = [];
  let childrenLoad = true;
  let childPrinted = false;
  for (const [name, node] of Object.entries(commands)) {
    const child = joined(path, name);
    if (isGroup(node)) {
      problems.push(...(await checkBranch(checking, child, node.commands)));
      continue;
    }
    const { value: checked, stray } = await watchStrayOutput(async () =>
      checkLeaf(checking, child, node),
    );
    problems.push(...checked.problems, ...strayProblems(child, stray));
    childrenLoad &&= checked.loaded;
    childPrinted ||= stray !== null;
  }
  if (!childrenLoad) return problems;
  const { value: described, stray } = await watchStrayOutput(async () =>
    describedProblems(checking, path),
  );
  return [...described, ...problems, ...strayProblems(path, childPrinted ? null : stray)];
}

async function contextProblems(checking: Checking): Promise<readonly CliProblem[]> {
  const answer = await discovered(checking, ["--context"]);
  if (!answer.ok) return [problem("", `--context failed: ${answer.message}`, answer.thrown)];
  const shipped = missingShippedResources(checking.cli, checking.packageRoot);
  return [
    ...answer.warnings
      .filter((warning) => warning.code !== SHIPPED_WARNING)
      .map((warning) => problem("", `--context warns ${warning.code}: ${warning.message}`)),
    ...shipped.map((warning) =>
      problem("", `A declared Shipped resource is missing: ${warning.message}`),
    ),
  ];
}

function registryProblems({ cli, packageRoot }: Checking): readonly CliProblem[] {
  const found = readNpmPackage(cli, packageRoot);
  if (found.kind !== "unusable-registry") return [];
  return [problem("", `The registry of its package cannot be used: ${found.problem}`)];
}

function skillProblem(fault: SkillFault): CliProblem {
  switch (fault.kind) {
    case "invalid":
      return problem("", `A Skill source is invalid: ${messageOf(fault.thrown)}`, fault.thrown);
    case "none":
      return problem(
        "",
        `The skills directory holds no Skill source: Expected a directory with a SKILL.md in ${fault.root}`,
      );
  }
}

/**
 * Checks before release what only shows at runtime: it loads every command, checks that each
 * module's `input` export is the object it passes to `defineCommand`, generates every `--help` and `--schema`, runs
 * `--context`, checks that every declared Shipped resource exists and that a command can name the registry its
 * package is installed from, renders every Skill source, and parses each Example without resolving Resource types
 * and round-trips it through render, bind and compare. It never builds the Dependencies and runs no handler,
 * and reports what the code it does call prints to stdout.
 * The package root defaults to the nearest `package.json` above the runner's working directory.
 */
export async function checkCli<const T extends Cli>(
  cli: T & InputPairChecks<T["commands"]>,
  options: CheckOptions = {},
): Promise<readonly CliProblem[]> {
  const checking: Checking = {
    cli,
    packageRoot: options.packageRoot ?? runnerPackageRoot(),
    scratch: join(tmpdir(), `${CHECK_PREFIX}${randomUUID()}`),
  };
  const { value: problems, stray } = await watchStrayOutput(async () => [
    ...(await contextProblems(checking)),
    ...registryProblems(checking),
    ...(await skillFaults(cli, checking.packageRoot)).map(skillProblem),
    ...(await checkBranch(checking, "", cli.commands)),
  ]);
  return [...problems, ...strayProblems("", stray)];
}
