import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { z } from "zod";

import { launchAgent } from "./modules/agent/agent.ts";
import { spellings } from "./modules/paths/paths.ts";
import { probe } from "./modules/agent/probe.ts";
import { audit, readable } from "./modules/agent/transcript.ts";
import { host } from "./modules/host/host.ts";
import { describeVerdict, judge } from "./modules/judge/judge.ts";
import {
  copyGivenFiles,
  createProject,
  packCore,
  type PackedCore,
  type Project,
  REPO,
} from "./modules/project/project.ts";
import type { TrialServices } from "./modules/trials/services.ts";
import { type Trial, TRIALS } from "./modules/trials/trials.ts";
import { describeUse, letSomeoneUse } from "./modules/user/user.ts";

const DEFAULT_MODEL = "claude-sonnet-5-6";
const DEFAULT_MINUTES = "90";
const MS_PER_MINUTE = 60_000;
const FAILED = 1;
const MINUTES_EXPECTED = "Expected --minutes <n>, a number above 0";

const optionsSchema = z.object({
  out: z.string({ error: "Expected --out <directory>, a new directory for the run's files" }),
  trial: z.enum(["commands", "sign-in"], {
    error: "Expected --trial commands or --trial sign-in",
  }),
  model: z.string(),
  minutes: z.coerce.number({ error: MINUTES_EXPECTED }).positive({ error: MINUTES_EXPECTED }),
});

interface Setting {
  readonly out: string;
  readonly model: string;
  readonly core: PackedCore;
  readonly trial: Trial;
  readonly services: TrialServices;
}

async function inNewProject<T>(
  { out, core, trial, services }: Setting,
  use: (project: Project) => Promise<T>,
): Promise<T> {
  const project = await createProject(trial, core, services.briefValues, out);
  try {
    return await use(project);
  } finally {
    await rm(project.root, { recursive: true, force: true });
  }
}

async function requireIsolation(setting: Setting): Promise<void> {
  const { out, model, services } = setting;
  const [serviceUrl] = services.urls;
  if (serviceUrl === undefined) throw new Error("Expected the trial to start a service");
  const { isolated, findings } = await inNewProject(setting, async (project) =>
    probe({ project, model, out, serviceUrl, shell: services.shell }),
  );
  for (const [finding, holds] of Object.entries(findings)) {
    host.print(`isolation: ${holds ? "yes" : "NO "} ${finding}`);
  }
  if (!isolated) {
    throw new Error(`Expected the probe to be isolated; read ${join(out, "probe.md")}`);
  }
}

async function trialRun(setting: Setting, minutes: number): Promise<boolean> {
  const { out, model, core, trial, services } = setting;
  const serviceUrls = services.urls;
  const given = join(out, "given");
  const kept = join(out, "project");
  const { launched, projectRoot } = await inNewProject(setting, async (project) => {
    await copyGivenFiles(project.directory, given);
    host.print(`the agent starts, with ${String(minutes)} minutes at most`);
    const result = await launchAgent({
      project,
      model,
      serviceUrls,
      shell: services.shell,
      out,
      name: "agent",
      prompt: trial.prompt,
      timeoutMs: minutes * MS_PER_MINUTE,
      hidden: [REPO, out],
    });
    await cp(project.directory, kept, { recursive: true, verbatimSymlinks: true });
    return { launched: result, projectRoot: project.root };
  });
  const jsonLines = await readFile(launched.transcript, "utf8");
  await writeFile(join(out, "agent.md"), readable(jsonLines));
  const audited = audit(jsonLines, {
    project: projectRoot,
    serviceUrls,
    forbidden: [...spellings(REPO), ...spellings(out), "authoring-trial", "Showcase"],
  });
  const run = {
    core: { version: core.version, sha256: core.digest },
    limitMinutes: minutes,
    timedOut: launched.timedOut,
    exitCode: launched.exitCode,
    durationMs: launched.durationMs,
    ...audited,
  };
  await writeFile(join(out, "run.json"), `${JSON.stringify(run, null, 2)}\n`);
  host.print(
    `the agent ended: ${audited.ending}, ${String(audited.turns)} turns, ${String(Math.round(launched.durationMs / MS_PER_MINUTE))} minutes`,
  );
  const verdict = await judge(trial, kept, given, out);
  const lines = describeVerdict(verdict);
  await writeFile(join(out, "verdict.txt"), `${lines.join("\n")}\n`);
  for (const line of lines) host.print(line);
  return verdict.passed;
}

function describe(error: unknown): string {
  if (error instanceof z.ZodError) return z.prettifyError(error);
  return error instanceof Error ? error.message : String(error);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: host.args.filter((argument) => argument !== "--"),
    options: {
      out: { type: "string" },
      trial: { type: "string", default: "commands" },
      model: { type: "string", default: DEFAULT_MODEL },
      minutes: { type: "string", default: DEFAULT_MINUTES },
      "probe-only": { type: "boolean", default: false },
      judge: { type: "string" },
      use: { type: "string" },
    },
  });
  const options = optionsSchema.parse(values);
  const out = resolve(options.out);
  await mkdir(out, { recursive: true });

  const trial = TRIALS[options.trial];
  if (values.use !== undefined) {
    const use = await letSomeoneUse({
      project: join(resolve(values.use), "project"),
      model: options.model,
      timeoutMs: options.minutes * MS_PER_MINUTE,
      out,
    });
    for (const line of describeUse(use)) host.print(line);
    if (!use.passed) host.setExitCode(FAILED);
  } else if (values.judge === undefined) {
    const core = await packCore(out);
    const services = await trial.start();
    try {
      const setting = { out, model: options.model, core, trial, services };
      if (services.shell.sandboxed) await requireIsolation(setting);
      if (!values["probe-only"] && !(await trialRun(setting, options.minutes))) {
        host.setExitCode(FAILED);
      }
    } finally {
      await services.stop();
    }
  } else {
    const kept = resolve(values.judge);
    const verdict = await judge(trial, join(kept, "project"), join(kept, "given"), out);
    for (const line of describeVerdict(verdict)) host.print(line);
    if (!verdict.passed) host.setExitCode(FAILED);
  }
}

try {
  await main();
} catch (error) {
  host.printError(describe(error));
  host.setExitCode(FAILED);
}
