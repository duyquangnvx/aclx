import { cp, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { z } from "zod";

import { type CodeCount, countCode } from "../count/count.ts";
import { textIfThere } from "../files/files.ts";
import { host } from "../host/host.ts";
import { runToFiles } from "../processes/processes.ts";
import { REPO, restoreGivenFiles } from "../project/project.ts";
import type { Trial } from "../trials/trials.ts";

const HOOK = join(import.meta.dirname, "check-cli-hook.ts");
const VITEST = join(
  dirname(createRequire(join(REPO, "package.json")).resolve("vitest/package.json")),
  "vitest.mjs",
);
const PROGRAM = join("dist", "main.js");

const problemsSchema = z.array(
  z.object({ path: z.string(), example: z.number().optional(), message: z.string() }),
);

const acceptanceSchema = z.object({
  testResults: z.array(
    z.object({
      name: z.string(),
      message: z.string().optional(),
      assertionResults: z.array(
        z.object({
          fullName: z.string(),
          status: z.string(),
          failureMessages: z.array(z.string()).nullable(),
        }),
      ),
    }),
  ),
});

interface Acceptance {
  readonly name: string;
  readonly passed: boolean;
  readonly failure: string | null;
}

/**
 * The result of judging one project. `checkCli` holds what it found, or null when the program never started a CLI for it
 * to check. `ownTests` is null when the trial does not ask for tests. `code` decides nothing.
 */
export interface Verdict {
  readonly passed: boolean;
  readonly changedFiles: readonly string[];
  readonly typecheck: boolean;
  readonly build: boolean;
  readonly ownTests: boolean | null;
  readonly checkCli: z.infer<typeof problemsSchema> | null;
  readonly acceptance: readonly Acceptance[];
  readonly code: CodeCount;
}

async function tsc(directory: string, out: string, name: string, args: readonly string[]) {
  const compiler = join(directory, "node_modules", "typescript", "bin", "tsc");
  const { exitCode } = await runToFiles(
    { command: host.nodePath, args: [compiler, ...args], cwd: directory, env: host.inherited },
    join(out, `${name}.log`),
    join(out, `${name}.err.log`),
  );
  return exitCode === 0;
}

async function ownTests(directory: string, out: string): Promise<boolean> {
  const { exitCode } = await runToFiles(
    {
      command: host.nodePath,
      args: ["--test", "dist/**/*.test.js"],
      cwd: directory,
      env: host.inherited,
    },
    join(out, "own-tests.log"),
    join(out, "own-tests.err.log"),
  );
  return exitCode === 0;
}

async function checkCli(directory: string, out: string): Promise<Verdict["checkCli"]> {
  const result = join(out, "check-cli.json");
  await rm(result, { force: true });
  await runToFiles(
    {
      command: host.nodePath,
      args: ["--import", pathToFileURL(HOOK).href, PROGRAM],
      cwd: directory,
      env: { ...host.inherited, CHECK_RESULT: result },
    },
    join(out, "check-cli.log"),
    join(out, "check-cli.err.log"),
  );
  const text = await textIfThere(result);
  return text === null ? null : problemsSchema.parse(JSON.parse(text));
}

async function acceptance(
  trial: Trial,
  directory: string,
  out: string,
): Promise<Verdict["acceptance"]> {
  const report = join(out, "acceptance.json");
  await rm(report, { force: true });
  await runToFiles(
    {
      command: host.nodePath,
      args: [
        VITEST,
        "run",
        "--config",
        join(trial.directory, "acceptance", "vitest.config.ts"),
        "--reporter=verbose",
        "--reporter=json",
        `--outputFile=${report}`,
      ],
      cwd: REPO,
      env: { ...host.inherited, TRIAL_PROGRAM: join(directory, PROGRAM) },
    },
    join(out, "acceptance.log"),
    join(out, "acceptance.err.log"),
  );
  const { testResults } = acceptanceSchema.parse(JSON.parse(await readFile(report, "utf8")));
  const broken = testResults.filter((file) => file.assertionResults.length === 0);
  if (broken.length > 0) {
    throw new Error(`Expected every acceptance file to run tests: ${JSON.stringify(broken)}`);
  }
  return testResults.flatMap((file) =>
    file.assertionResults.map(({ fullName, status, failureMessages }) => ({
      name: `${file.name.replace(/^.*[/\\]/u, "").replace(".test.ts", "")}: ${fullName}`,
      passed: status === "passed",
      failure: failureMessages?.[0] ?? null,
    })),
  );
}

/**
 * Judges a copy of the project, so that the project stays as the agent left it. `given` holds the
 * files the brief told the agent to leave alone; the copy is judged with those.
 */
export async function judge(
  trial: Trial,
  project: string,
  given: string,
  out: string,
): Promise<Verdict> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "judge-")));
  const directory = join(root, "project");
  try {
    await cp(project, directory, { recursive: true, verbatimSymlinks: true });
    await rm(join(directory, "dist"), { recursive: true, force: true });
    const changedFiles = await restoreGivenFiles(given, directory);
    const typecheck = await tsc(directory, out, "typecheck", ["--noEmit"]);
    const build = await tsc(directory, out, "build", []);
    const problems = await checkCli(directory, out);
    const own = trial.ownTests ? await ownTests(directory, out) : null;
    const tests = await acceptance(trial, directory, out);
    const verdict: Verdict = {
      passed:
        typecheck &&
        build &&
        problems?.length === 0 &&
        own !== false &&
        tests.every((result) => result.passed),
      changedFiles,
      typecheck,
      build,
      ownTests: own,
      checkCli: problems,
      acceptance: tests,
      code: await countCode(directory),
    };
    await writeFile(join(out, "verdict.json"), `${JSON.stringify(verdict, null, 2)}\n`);
    return verdict;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function word(passed: boolean): string {
  return passed ? "pass" : "FAIL";
}

function describeCode({ requests, lines, unreadable }: CodeCount): readonly string[] {
  return [
    `lines of code: ${String(lines.all)}, about HTTP ${String(lines.http)}, about failures ${String(lines.failures)}, about either ${String(lines.either)}`,
    ...requests.map(({ file, uses }) => `  ${file} uses ${uses.join(", ")}`),
    ...unreadable.map((file) => `  ${file} is no valid TypeScript and is not counted`),
  ];
}

/** The verdict in lines a person reads. */
export function describeVerdict(verdict: Verdict): readonly string[] {
  const passed = verdict.acceptance.filter((result) => result.passed).length;
  return [
    `RESULT: ${verdict.passed ? "PASS" : "FAIL"}`,
    `typecheck: ${word(verdict.typecheck)}`,
    `build: ${word(verdict.build)}`,
    `checkCli: ${verdict.checkCli === null ? "FAIL (no CLI was started)" : word(verdict.checkCli.length === 0)}`,
    ...(verdict.ownTests === null ? [] : [`its own tests: ${word(verdict.ownTests)}`]),
    ...(verdict.checkCli ?? []).map(({ path, message }) => `  ${path || "(the CLI)"}: ${message}`),
    `acceptance tests: ${String(passed)} of ${String(verdict.acceptance.length)}`,
    ...verdict.acceptance
      .filter((result) => !result.passed)
      .map((result) => `  FAIL ${result.name}`),
    ...describeCode(verdict.code),
    ...verdict.changedFiles.map((name) => `changed although told not to: ${name}`),
  ];
}
