import { spawnSync } from "node:child_process";
import { type Dirent, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { z } from "zod";

const CANARY_DIR = "lint/canary";
const OXLINT = "node_modules/oxlint/bin/oxlint";
const RULE_NAME = /^(?<plugin>[a-z-]+)\.(?<rule>[a-z-]+)$/u;
const TS_FILE = /(?:\.test)?\.ts$/u;

const reportSchema = z.object({
  diagnostics: z.array(z.object({ code: z.string().optional(), filename: z.string() })),
});

const toPosix = (path: string): string => path.replaceAll("\\", "/");

function parseReport(stdout: string, stderr: string): z.infer<typeof reportSchema> {
  try {
    return reportSchema.parse(JSON.parse(stdout));
  } catch (error) {
    throw new Error(
      `Expected a JSON report from oxlint, got:
${stdout}${stderr}`,
      { cause: error },
    );
  }
}

const filesUnder = (dir: string): readonly Dirent[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return filesUnder(join(dir, entry.name));
    return entry.isFile() ? [entry] : [];
  });

const ruleCode = (name: string): string | undefined => {
  const groups = RULE_NAME.exec(name)?.groups;
  return groups ? `${groups.plugin}(${groups.rule})` : undefined;
};

const expectedCode = (file: string): string | undefined => {
  const parts = toPosix(relative(CANARY_DIR, file)).split("/");
  const name = parts.at(-1)?.replace(TS_FILE, "") ?? "";
  return ruleCode(name) ?? parts.slice(0, -1).toReversed().map(ruleCode).find(Boolean);
};

const canaries = filesUnder(CANARY_DIR).flatMap((entry) => {
  if (!TS_FILE.test(entry.name)) return [];
  const file = toPosix(join(entry.parentPath, entry.name));
  const code = expectedCode(file);
  return code === undefined ? [] : [{ file, code }];
});

const run = spawnSync(process.execPath, [OXLINT, "--type-aware", "--format=json", CANARY_DIR], {
  encoding: "utf8",
});
const report = parseReport(run.stdout, run.stderr);
const fired = new Set(
  report.diagnostics.map((diagnostic) => `${diagnostic.code} ${toPosix(diagnostic.filename)}`),
);
const silent = canaries.filter((canary) => !fired.has(`${canary.code} ${canary.file}`));

for (const canary of silent) {
  process.stderr.write(
    `${canary.file}: ${canary.code} did not fire. Turn the rule back on, or fix the rule.\n`,
  );
}
process.stdout.write(
  `${canaries.length - silent.length} of ${canaries.length} lint canaries fired.\n`,
);
process.exitCode = canaries.length > 0 && silent.length === 0 ? 0 : 1;
