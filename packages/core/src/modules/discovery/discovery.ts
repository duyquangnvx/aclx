import type { Cli, Json } from "../definition/define.ts";
import { deriveStrategy } from "../envelope/catalog.ts";
import {
  catalogError,
  type DiscoveryEnvelope,
  type Warning,
  writeEnvelope,
} from "../envelope/envelope.ts";
import type { Host } from "../host/host.ts";
import { readPackageVersion } from "../resources/package-version.ts";
import { resolveShippedResources } from "../resources/shipped-resources.ts";

const DISCOVERY_FLAGS = ["--context", "--version"] as const;
const END_OF_FLAGS = "--";
const SUCCESS_EXIT_CODE = 0;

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
  const end = argv.indexOf(END_OF_FLAGS);
  return (end === -1 ? argv : argv.slice(0, end)).find(isDiscoveryFlag);
}

function printVersion(host: Host, startedAt: number): DiscoveryReport {
  const version = readPackageVersion(host.packageRoot());
  if (version.ok) {
    host.stdout.write(`${version.version}\n`);
    host.setExitCode(SUCCESS_EXIT_CODE);
    return { envelope: null };
  }
  const envelope: DiscoveryEnvelope = {
    ok: false,
    error: catalogError({
      code: "INTERNAL",
      message: "Unexpected error in --version",
      outcome: "not_applied",
      strategy: deriveStrategy("INTERNAL", "not_applied", undefined),
      details: null,
    }),
    meta: { durationMs: host.now() - startedAt, warnings: [] },
  };
  writeEnvelope(envelope, host);
  return { envelope, thrown: new Error(version.problem) };
}

export type CliContext = {
  readonly name: string;
  readonly version: string | null;
  readonly docs: string | null;
  readonly changelog: string | null;
  readonly app: Json;
};

type AppContext = { readonly app: Json; readonly warning?: Warning };

function appContext(extension: Cli["context"]): AppContext {
  if (extension === undefined) return { app: null };
  try {
    return { app: extension() };
  } catch (thrown) {
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    return {
      app: null,
      warning: { code: "CONTEXT_FAILED", message: `The context extension threw: ${message}` },
    };
  }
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

/** Answers a Discovery flag on the fast path: no command loads and no other argument is validated. */
export function discover(flag: DiscoveryFlag, cli: Cli, host: Host): DiscoveryReport {
  const startedAt = host.now();
  switch (flag) {
    case "--context":
      return reportContext(cli, host, startedAt);
    case "--version":
      return printVersion(host, startedAt);
  }
}
