import { join } from "node:path";

import { z } from "zod";

import { type Cli, defineCommand } from "../definition/define.ts";
import { type FrameworkCommand, plainCommand } from "../definition/framework-command.ts";
import { fail } from "../envelope/fail.ts";
import type { Host } from "../host/host.ts";
import { readPackageVersion } from "../resources/package-version.ts";
import { skillsDirectory } from "../resources/shipped-resources.ts";
import { collection, page } from "../schema/collection.ts";
import { workspaceRoot } from "../workspace/workspace.ts";
import { SIDECAR, sidecarOf, type State, STATES, stateOf } from "./lib/installed.ts";
import { removeDirectory, replaceDirectory } from "./lib/replace.ts";
import { type RenderedSkill, renderSources, renderTarget } from "./lib/sources.ts";

/** What the `self skills` commands act on: the CLI whose skills they install and the Host they run on. */
export type SkillScope = { readonly cli: Cli; readonly host: Host };

export type SkillCommandName = "install" | "status" | "uninstall";

const HARNESS_DIRECTORIES = [
  [".agents", "skills"],
  [".claude", "skills"],
] as const;

type Target = {
  readonly skill: RenderedSkill;
  readonly dir: string;
  readonly state: State;
};

const projectInput = {
  project: z
    .boolean()
    .default(false)
    .describe("Use the project root instead of the home directory"),
};

const changingInput = {
  ...projectInput,
  force: z
    .boolean()
    .default(false)
    .describe("Also replace or remove skills changed by someone else"),
};

const Row = z.object({ skill: z.string(), dir: z.string(), state: z.enum(STATES) });

const INSTALL_CHANGES = ["create", "update", "replace", "keep"] as const;
const UNINSTALL_CHANGES = ["remove", "keep"] as const;

const installChanges = z.array(Row.extend({ change: z.enum(INSTALL_CHANGES) }));
const uninstallChanges = z.array(Row.extend({ change: z.enum(UNINSTALL_CHANGES) }));
const conflictRows = z.array(Row);

const installed = z.object({ changes: installChanges });
const uninstalled = z.object({ changes: uninstallChanges });
const installPlan = z.object({ changes: installChanges, conflicts: conflictRows });
const uninstallPlan = z.object({ changes: uninstallChanges, conflicts: conflictRows });

type InstallChange = (typeof INSTALL_CHANGES)[number];
type UninstallChange = (typeof UNINSTALL_CHANGES)[number];

async function assess({ cli, host }: SkillScope, project: boolean): Promise<readonly Target[]> {
  const packageRoot = host.packageRoot();
  const skills = await renderSources(
    skillsDirectory(cli, packageRoot),
    renderTarget(cli, packageRoot),
  );
  const base = project
    ? workspaceRoot({ cliName: cli.name, env: host.env, cwd: host.cwd })
    : host.home;
  const targets: Target[] = [];
  for (const skill of skills) {
    for (const parts of HARNESS_DIRECTORIES) {
      const dir = join(base, ...parts, skill.name);
      targets.push({ skill, dir, state: await stateOf(dir, skill, cli.name) });
    }
  }
  return targets;
}

type Row = z.infer<typeof Row>;

function row({ skill, dir, state }: Target): Row {
  return { skill: skill.name, dir, state };
}

function installChange(state: State, force: boolean): InstallChange | null {
  switch (state) {
    case "missing":
      return "create";
    case "outdated":
      return "update";
    case "current":
      return "keep";
    case "modified":
    case "foreign":
      return force ? "replace" : null;
  }
}

function uninstallChange(state: State, force: boolean): UninstallChange | null {
  switch (state) {
    case "current":
    case "outdated":
      return "remove";
    case "modified":
      return force ? "remove" : null;
    case "missing":
    case "foreign":
      return "keep";
  }
}

type Planned<A> = {
  readonly changes: (Row & { readonly change: A })[];
  readonly conflicts: Row[];
};

function planWith<A>(targets: readonly Target[], decide: (state: State) => A | null): Planned<A> {
  const changes: Planned<A>["changes"] = [];
  const conflicts: Row[] = [];
  for (const target of targets) {
    const change = decide(target.state);
    if (change === null) conflicts.push(row(target));
    else changes.push({ ...row(target), change });
  }
  return { changes, conflicts };
}

function conflict(verb: string, conflicts: Planned<unknown>["conflicts"]) {
  const listed = conflicts.map(({ dir, state }) => `${dir} (${state})`).join(", ");
  return fail("CONFLICT", {
    message: `Will not ${verb} skills changed by someone else without --force: ${listed}`,
  });
}

function stateCommand(scope: SkillScope) {
  return defineCommand({
    description: "Show each skill's state in every harness directory",
    input: projectInput,
    output: collection(Row),
    execution: { effect: "read" },
    run: async ({ input }) => page((await assess(scope, input.project)).map(row)),
  });
}

function installCommand(scope: SkillScope) {
  const { cli, host } = scope;
  return defineCommand({
    description: "Install the CLI's skills into every harness directory",
    input: changingInput,
    output: installed,
    planOutput: installPlan,
    execution: { effect: "destructive", idempotency: "natural", confirm: (input) => input.force },
    errors: ["CONFLICT"],
    plan: async ({ input }) =>
      planWith(await assess(scope, input.project), (state) => installChange(state, input.force)),
    run: async ({ input }) => {
      const targets = await assess(scope, input.project);
      const { changes, conflicts } = planWith(targets, (state) =>
        installChange(state, input.force),
      );
      if (conflicts.length > 0) return conflict("replace", conflicts);
      const version = readPackageVersion(host.packageRoot());
      for (const target of targets) {
        if (installChange(target.state, input.force) === "keep") continue;
        const sidecar = sidecarOf(target.skill, cli.name, version.ok ? version.version : null);
        const files = new Map(target.skill.files);
        files.set(SIDECAR, new TextEncoder().encode(`${JSON.stringify(sidecar, null, 2)}\n`));
        await replaceDirectory(target.dir, files);
      }
      return { changes };
    },
  });
}

function uninstallCommand(scope: SkillScope) {
  return defineCommand({
    description: "Remove the skills this CLI installed from every harness directory",
    input: changingInput,
    output: uninstalled,
    planOutput: uninstallPlan,
    execution: { effect: "destructive", idempotency: "natural", confirm: (input) => input.force },
    errors: ["CONFLICT"],
    plan: async ({ input }) =>
      planWith(await assess(scope, input.project), (state) => uninstallChange(state, input.force)),
    run: async ({ input }) => {
      const targets = await assess(scope, input.project);
      const { changes, conflicts } = planWith(targets, (state) =>
        uninstallChange(state, input.force),
      );
      if (conflicts.length > 0) return conflict("remove", conflicts);
      for (const { dir, change } of changes) {
        if (change === "remove") await removeDirectory(dir);
      }
      return { changes };
    },
  });
}

/** One of the framework's `self skills` commands, bound to the CLI and Host it serves. */
export function skillCommand(name: SkillCommandName, scope: SkillScope): FrameworkCommand {
  switch (name) {
    case "install":
      return plainCommand(installCommand(scope), "unused");
    case "status":
      return plainCommand(stateCommand(scope), "unused");
    case "uninstall":
      return plainCommand(uninstallCommand(scope), "unused");
  }
}
