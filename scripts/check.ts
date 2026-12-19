import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { configDefaults } from "vitest/config";
import { z } from "zod";

const LISTED_PER_CHECK = 20;
const OXLINT = "node_modules/oxlint/bin/oxlint";
const LINT_IGNORED = "lint/canary/**";

const labelSchema = z.object({ span: z.object({ line: z.number() }) });

const lintReportSchema = z.object({
  diagnostics: z.array(
    z.object({
      code: z.string(),
      filename: z.string(),
      labels: z.tuple([labelSchema], labelSchema),
    }),
  ),
});

const testReportSchema = z.object({
  testResults: z.array(
    z.object({
      name: z.string(),
      status: z.enum(["passed", "failed"]),
      message: z.string(),
      assertionResults: z.array(
        z.object({
          ancestorTitles: z.array(z.string()),
          title: z.string(),
          status: z.enum(["passed", "failed", "skipped", "pending", "todo", "disabled"]),
        }),
      ),
    }),
  ),
});

type Check = {
  readonly name: string;
  readonly args: readonly string[];
  readonly failures?: () => readonly string[];
};

const toPosix = (path: string): string => path.replaceAll("\\", "/");

function parseJson(text: string, source: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Expected a JSON report from ${source}, got ${text.length} other characters`, {
      cause: error,
    });
  }
}

function parseReport<T>(schema: z.ZodType<T>, text: string, source: string): T {
  const parsed = schema.safeParse(parseJson(text, source));
  if (parsed.success) return parsed.data;
  const [issue] = parsed.error.issues;
  const where =
    issue === undefined
      ? ""
      : ` to have ${issue.path.filter((key) => typeof key === "string").join(".")} (${issue.message})`;
  throw new Error(`Expected the JSON report from ${source}${where}`, { cause: parsed.error });
}

function lintFailures(): readonly string[] {
  const run = spawnSync(
    process.execPath,
    [OXLINT, "--type-aware", "--format=json", `--ignore-pattern=${LINT_IGNORED}`],
    { encoding: "utf8" },
  );
  const { diagnostics } = parseReport(lintReportSchema, run.stdout, "oxlint");
  return diagnostics
    .map(({ filename, labels: [label], code }) => ({
      file: toPosix(filename),
      line: label.span.line,
      rule: code,
    }))
    .toSorted((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
    .map(({ file, line, rule }) => `${file}:${line} ${rule}`);
}

function testFailures(reportFile: string): readonly string[] {
  const root = realpathSync(process.cwd());
  const { testResults } = parseReport(
    testReportSchema,
    readFileSync(reportFile, "utf8"),
    `vitest at ${reportFile}`,
  );
  return testResults.flatMap(({ name, status, message, assertionResults }) => {
    const file = toPosix(relative(root, name));
    const failed = assertionResults.filter((assertion) => assertion.status === "failed");
    if (failed.length === 0) {
      return status === "failed" ? [`${file}: ${message.split("\n")[0] ?? ""}`] : [];
    }
    return failed.map(({ ancestorTitles, title }) => [file, ...ancestorTitles, title].join(" > "));
  });
}

function readFailures(check: Check): readonly string[] {
  try {
    return check.failures?.() ?? [];
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    return [`${error.message}; its output above shows what failed`];
  }
}

function failuresBlock(failed: readonly Check[]): readonly string[] {
  const sections = failed.flatMap((check) => {
    const entries = readFailures(check);
    if (entries.length === 0) return [];
    const more = entries.length - LISTED_PER_CHECK;
    return [
      `  ${check.name}`,
      ...entries.slice(0, LISTED_PER_CHECK).map((entry) => `    ${entry}`),
      ...(more > 0 ? [`    …and ${more} more`] : []),
    ];
  });
  return sections.length === 0 ? [] : ["Failures:", ...sections];
}

const reports = mkdtempSync(join(tmpdir(), "check-"));
const testReport = join(reports, "vitest.json");

const CHECKS: readonly Check[] = [
  { name: "format:check", args: [] },
  { name: "typecheck", args: [] },
  { name: "build", args: [] },
  { name: "lint", args: [], failures: lintFailures },
  { name: "canaries", args: [] },
  { name: "skills", args: [] },
  { name: "knip", args: [] },
  {
    name: "test",
    args: [
      ...configDefaults.reporters.map((reporter) => `--reporter=${reporter}`),
      "--reporter=json",
      `--outputFile.json=${testReport}`,
    ],
    failures: () => testFailures(testReport),
  },
  { name: "typetest", args: [] },
];

try {
  const failed = CHECKS.filter((check) => {
    process.stdout.write(`\n> ${check.name}\n`);
    const run = spawnSync(`pnpm run --silent ${[check.name, ...check.args].join(" ")}`, {
      stdio: "inherit",
      shell: true,
    });
    return run.status !== 0;
  });
  const failures = failuresBlock(failed);
  process.stdout.write(
    [
      "",
      ...(failures.length === 0 ? [] : [...failures, ""]),
      failed.length === 0
        ? "RESULT: PASS"
        : `RESULT: FAIL (${failed.map((check) => check.name).join(", ")})`,
      "",
    ].join("\n"),
  );
  process.exitCode = failed.length === 0 ? 0 : 1;
} finally {
  rmSync(reports, { recursive: true, force: true });
}
