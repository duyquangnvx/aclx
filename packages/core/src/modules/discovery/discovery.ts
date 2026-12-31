import { z } from "zod";

import { beforeEndOfFlags } from "../binding/reserved.ts";
import { locateCommand } from "../command-tree/resolve.ts";
import type { Commands } from "../command-tree/tree.ts";
import { tokenVariable } from "../definition/auth.ts";
import { type Cli, loadedCommand } from "../definition/define.ts";
import { type CatalogError, catalogError, type Json, type Standing } from "../envelope/catalog.ts";
import { type DiscoveryEnvelope, type Warning, writeEnvelope } from "../envelope/envelope.ts";
import { lostAnswer } from "../envelope/lost-answer.ts";
import type { Host } from "../host/host.ts";
import { readPackageDescription, readPackageVersion } from "../resources/package-version.ts";
import { resolveShippedResources } from "../resources/shipped-resources.ts";
import { selfCommands } from "../self/self.ts";
import { type Variable, variablesOf } from "../settings/settings.ts";
import { entriesOf } from "./lib/described.ts";
import { groupContract, leafContract, rootContract } from "./lib/contract.ts";
import { groupHelp, leafHelp, rootHelp } from "./lib/help.ts";

const DISCOVERY_FLAGS = ["--help", "-h", "--schema", "--context", "--version"] as const;
const SUCCESS_EXIT_CODE = 0;

const ENVIRONMENT_KEY = "environment";
const THREW = "The context extension threw";
const NOT_JSON = "The context extension returned a value that JSON cannot carry";
const RESERVED_KEY = `The context extension returned '${ENVIRONMENT_KEY}', a key the framework keeps for the variables of the CLI`;

type DiscoveryFlag = (typeof DISCOVERY_FLAGS)[number];

export type DiscoveryReport = {
  readonly envelope: DiscoveryEnvelope | null;
  readonly thrown?: unknown;
};

function isDiscoveryFlag(token: string): token is DiscoveryFlag {
  return (DISCOVERY_FLAGS as readonly string[]).includes(token);
}

/** The first Discovery flag before `--`, wherever it stands among the other arguments. */
export function findDiscoveryFlag(argv: readonly string[]): DiscoveryFlag | undefined {
  return beforeEndOfFlags(argv).find(isDiscoveryFlag);
}

function failed(
  host: Host,
  startedAt: number,
  error: CatalogError,
  thrown?: unknown,
): DiscoveryReport {
  const envelope: DiscoveryEnvelope = {
    ok: false,
    error,
    meta: { durationMs: host.now() - startedAt, warnings: [] },
  };
  writeEnvelope(envelope, host);
  return thrown === undefined ? { envelope } : { envelope, thrown };
}

const NOTHING_CHANGED: Standing = { outcome: "not_applied" };

function internal(host: Host, startedAt: number, where: string, thrown: unknown): DiscoveryReport {
  const error = catalogError(NOTHING_CHANGED, {
    code: "INTERNAL",
    message: `Unexpected error in ${where}`,
    details: null,
  });
  return failed(host, startedAt, error, thrown);
}

function printVersion(host: Host, startedAt: number): DiscoveryReport {
  const version = readPackageVersion(host.packageRoot());
  if (version.ok) {
    host.stdout.write(`${version.version}\n`);
    host.setExitCode(SUCCESS_EXIT_CODE);
    return { envelope: null };
  }
  return internal(host, startedAt, "--version", new Error(version.problem));
}

function treeOf(cli: Cli, host: Host): Commands {
  return { ...cli.commands, ...selfCommands(cli, host) };
}

type Answer =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "data"; readonly data: unknown }
  | { readonly kind: "error"; readonly error: CatalogError };

async function answerFor(flag: "--help" | "--schema", cli: Cli, host: Host): Promise<Answer> {
  const located = locateCommand(treeOf(cli, host), host.argv);
  switch (located.kind) {
    case "unknown": {
      const error = catalogError(
        { outcome: "not_started" },
        {
          code: "UNKNOWN_COMMAND",
          message: located.message,
          details: { candidates: located.candidates },
        },
      );
      return { kind: "error", error };
    }
    case "leaf": {
      const command = loadedCommand(located.path, (await located.load()).default);
      return flag === "--help"
        ? { kind: "text", text: leafHelp(cli.name, located.path, command) }
        : { kind: "data", data: leafContract(cli, located.path, command) };
    }
    case "group": {
      const entries = await entriesOf(located);
      if (located.description !== null) {
        return flag === "--help"
          ? { kind: "text", text: groupHelp(cli.name, located.path, located.description, entries) }
          : { kind: "data", data: groupContract(located.path, located.description, entries) };
      }
      const description = readPackageDescription(host.packageRoot());
      if (flag === "--help") {
        const hasProfiles = cli.settings !== undefined;
        return { kind: "text", text: rootHelp(cli.name, description, entries, hasProfiles) };
      }
      const version = readPackageVersion(host.packageRoot());
      return {
        kind: "data",
        data: rootContract({
          name: cli.name,
          version: version.ok ? version.version : null,
          description,
          entries,
        }),
      };
    }
  }
}

async function describe(
  flag: "--help" | "--schema",
  cli: Cli,
  host: Host,
  startedAt: number,
): Promise<DiscoveryReport> {
  let answer: Answer;
  try {
    answer = await answerFor(flag, cli, host);
  } catch (thrown) {
    const path = locateCommand(treeOf(cli, host), host.argv);
    const where = [cli.name, path.kind === "unknown" ? "" : path.path, flag]
      .filter((word) => word !== "")
      .join(" ");
    return internal(host, startedAt, where, thrown);
  }
  if (answer.kind === "error") return failed(host, startedAt, answer.error);
  if (answer.kind === "text") {
    host.stdout.write(answer.text);
    host.setExitCode(SUCCESS_EXIT_CODE);
    return { envelope: null };
  }
  const envelope: DiscoveryEnvelope = {
    ok: true,
    data: answer.data,
    meta: { durationMs: host.now() - startedAt, warnings: [] },
  };
  writeEnvelope(envelope, host);
  return { envelope };
}

export type CliContext = {
  readonly name: string;
  readonly version: string | null;
  readonly docs: string | null;
  readonly changelog: string | null;
  readonly environment: Readonly<Record<string, Variable>>;
  readonly app: Json;
};

type AppContext = { readonly app: Json; readonly warning?: Warning };

function noAppContext(message: string): AppContext {
  return { app: null, warning: { code: "CONTEXT_FAILED", message } };
}

function takesReservedKey(app: Json): boolean {
  return typeof app === "object" && app !== null && Object.hasOwn(app, ENVIRONMENT_KEY);
}

function appContext(extension: Cli["context"]): AppContext {
  if (extension === undefined) return { app: null };
  let returned: Json;
  try {
    returned = extension();
  } catch {
    return noAppContext(THREW);
  }
  let app: Json;
  try {
    app = z.json().parse(JSON.parse(JSON.stringify(returned)));
  } catch {
    return noAppContext(NOT_JSON);
  }
  return takesReservedKey(app) ? noAppContext(RESERVED_KEY) : { app };
}

const TOKEN: Variable = {
  description: "An access token that signs one call in, without a Profile",
  required: false,
};

function environmentOf({ name, settings, auth }: Cli): CliContext["environment"] {
  return {
    ...(settings === undefined ? {} : variablesOf(settings, name)),
    ...(auth === undefined ? {} : { [tokenVariable(name)]: TOKEN }),
  };
}

function reportContext(cli: Cli, host: Host, startedAt: number): DiscoveryReport {
  const packageRoot = host.packageRoot();
  const version = readPackageVersion(packageRoot);
  const resources = resolveShippedResources(cli, packageRoot);
  const app = appContext(cli.context);
  const warnings = [
    ...(version.ok ? [] : [{ code: "MISSING_VERSION", message: version.problem }]),
    ...resources.warnings,
    ...(app.warning === undefined ? [] : [app.warning]),
  ];
  const data: CliContext = {
    name: cli.name,
    version: version.ok ? version.version : null,
    docs: resources.docs,
    changelog: resources.changelog,
    environment: environmentOf(cli),
    app: app.app,
  };
  const envelope: DiscoveryEnvelope = {
    ok: true,
    data,
    meta: { durationMs: host.now() - startedAt, warnings },
  };
  writeEnvelope(envelope, host);
  return { envelope };
}

async function answerFlag(
  flag: DiscoveryFlag,
  cli: Cli,
  host: Host,
  startedAt: number,
): Promise<DiscoveryReport> {
  switch (flag) {
    case "--help":
    case "-h":
      return describe("--help", cli, host, startedAt);
    case "--schema":
      return describe("--schema", cli, host, startedAt);
    case "--context":
      return reportContext(cli, host, startedAt);
    case "--version":
      return printVersion(host, startedAt);
  }
}

/** Answers a Discovery flag on the fast path: no command loads and no other argument is validated. */
export async function discover(
  flag: DiscoveryFlag,
  cli: Cli,
  host: Host,
): Promise<DiscoveryReport> {
  const startedAt = host.now();
  const report = await answerFlag(flag, cli, host, startedAt);
  if (report.envelope?.ok === false) return report;
  const lost = await lostAnswer(host, NOTHING_CHANGED);
  return lost === null ? report : failed(host, startedAt, lost);
}
