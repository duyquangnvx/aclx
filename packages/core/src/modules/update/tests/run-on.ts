import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { onTestFinished } from "vitest";

import { type Cli, defineCli } from "../../../index.ts";
import type { Host, NpmEnd } from "../../host/host.ts";
import { runPipeline } from "../../pipeline/run-pipeline.ts";
import { createFakeHost, FIXED_TIME, type Interrupts } from "../../testing/fake-host.ts";

const cli = defineCli({ name: "shop", commands: {} });

type Manifest = Readonly<Record<string, unknown>>;

export const SHOP: Manifest = { name: "@acme/shop", version: "1.4.0" };

type Npm = {
  readonly view: NpmEnd;
  readonly root: NpmEnd;
  readonly asked: (readonly string[])[];
};

const GLOBAL_ROOT_WITHOUT_THE_PACKAGE = join(import.meta.dirname, "global", "lib", "node_modules");

export function ended(exitCode: number, stdout: string, stderr = ""): NpmEnd {
  return { kind: "ended", exitCode, stdout, stderr };
}

/** npm 12 prints one version as a list of one. */
export function latest(version: string): NpmEnd {
  return ended(0, `${JSON.stringify([version], null, 2)}\n`);
}

export function npmFailed(code: string, summary: string): NpmEnd {
  return ended(1, JSON.stringify({ error: { code, summary, detail: "" } }));
}

/** An npm that gives `view` as the latest version, and installs global packages into `globalRoot`, by default a folder that holds no package of the test. */
export function npm(view: NpmEnd, globalRoot = GLOBAL_ROOT_WITHOUT_THE_PACKAGE): Npm {
  return { view, root: ended(0, `${globalRoot}\n`), asked: [] };
}

/** A fresh directory for a test, by its real path. */
export async function freshDirectory(): Promise<string> {
  const made = await realpath(await mkdtemp(join(tmpdir(), "aclx-update-")));
  onTestFinished(async () => rm(made, { recursive: true, force: true }));
  return made;
}

/** Writes a package into its folder under `node_modules`, and gives that folder. */
export async function installed(nodeModules: string, manifest = SHOP): Promise<string> {
  const folder = join(nodeModules, ...String(manifest["name"]).split("/"));
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "package.json"), JSON.stringify(manifest));
  return folder;
}

type On = {
  readonly npm: Npm;
  readonly packageRoot: string;
  readonly cli?: Cli;
  readonly platform?: NodeJS.Platform;
  readonly interrupts?: Interrupts;
  readonly argv?: readonly string[];
};

/** Runs `shop self update-check` with the npm of the test on a Host that is Linux unless told otherwise. */
export async function updateCheck(on: On) {
  const fake = createFakeHost({
    argv: ["self", "update-check", ...(on.argv ?? [])],
    packageRoot: on.packageRoot,
    nextSequence: () => 0,
    stdin: "",
    cwd: on.packageRoot,
    tmpdir: on.packageRoot,
    home: on.packageRoot,
    env: {},
    now: FIXED_TIME,
    tty: false,
    interrupts: on.interrupts,
  });
  const answer: Host["npm"] = async (args) => {
    on.npm.asked.push(args);
    const answers = { view: on.npm.view, root: on.npm.root };
    const given = args[0] === "view" || args[0] === "root" ? answers[args[0]] : undefined;
    if (given === undefined) throw new Error(`Expected no question like npm ${args.join(" ")}`);
    return given;
  };
  const host: Host = { ...fake, platform: on.platform ?? fake.platform, npm: answer };
  const { envelope } = await runPipeline(on.cli ?? cli, host);
  return { envelope, exitCode: fake.exitCode(), stderr: fake.stderrText() };
}
