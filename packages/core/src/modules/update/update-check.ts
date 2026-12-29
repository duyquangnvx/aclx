import { z } from "zod";

import type { Cli } from "../definition/define.ts";
import type { FrameworkCommand } from "../definition/framework-command.ts";
import { failedBy } from "../envelope/attempt.ts";
import { fail, type Failed } from "../envelope/fail.ts";
import type { Host } from "../host/host.ts";
import { type PackageName, readPackageName } from "../resources/package-name.ts";
import { type PackageVersion, readPackageVersion } from "../resources/package-version.ts";
import { readPublishRegistry } from "../resources/publish-registry.ts";
import { skillsDirectory } from "../resources/shipped-resources.ts";
import { commandLine } from "./lib/command-line.ts";
import { globalPrefix } from "./lib/global-prefix.ts";
import { questionsAbout } from "./lib/npm.ts";
import { isNewer } from "./lib/versions.ts";

/** What `self update-check` asks about: the CLI and the Host it runs on. */
export type UpdateScope = { readonly cli: Cli; readonly host: Host };

const versions = {
  current: z.string().describe("The version that runs"),
  latest: z.string().describe("The version that the registry tags latest"),
};
const IN_ORDER =
  "What to run to get the latest version, in this order, up to the first one that fails";
const commandLines = z.array(z.string()).nonempty().describe(IN_ORDER);
const noCommands = z.array(z.string()).max(0).describe(IN_ORDER);
const noCommandBecause = z
  .string()
  .describe("Why there is no command although a newer version is out");

const output = z.union([
  z.object({ ...versions, upToDate: z.literal(true), commands: noCommands, reason: z.null() }),
  z.object({ ...versions, upToDate: z.literal(false), commands: commandLines, reason: z.null() }),
  z.object({
    ...versions,
    upToDate: z.literal(false),
    commands: noCommands,
    reason: noCommandBecause,
  }),
]);

type Answer = z.infer<typeof output>;

type Installation = {
  readonly packageRoot: string;
  readonly name: string;
  readonly version: string;
};

function onNoRegistry(name: PackageName, version: PackageVersion) {
  if (name.kind === "private") {
    const message =
      "The package.json of this CLI says that the package is private, so no registry has a newer version";
    return fail("NOT_FOUND", { message });
  }
  const problems = [name, version].flatMap((read) => ("problem" in read ? [read.problem] : []));
  return fail("NOT_FOUND", { message: `No registry can be asked. ${problems.join(". ")}` });
}

function registryFlagsOf({ packageRoot, name }: Installation): readonly string[] {
  const registry = readPublishRegistry(packageRoot);
  if (registry === null) return [];
  const [scope] = name.split("/");
  return [name.startsWith("@") ? `--${scope}:registry=${registry}` : `--registry=${registry}`];
}

type Given = Pick<Parameters<FrameworkCommand["run"]>[0], "signal" | "report">;

async function check(
  { cli, host }: UpdateScope,
  installation: Installation,
  given: Given,
): Promise<Answer | Failed> {
  const { packageRoot, name, version: current } = installation;
  const { platform } = host;
  const registryFlags = registryFlagsOf(installation);
  const npm = questionsAbout({ name, registryFlags, host, ...given });
  const found = await npm.latest();
  if (!found.ok) return failedBy(found.problem);
  const latest = found.value;
  if (!isNewer(latest, current)) {
    return { current, latest, upToDate: true, commands: [], reason: null };
  }
  const root = await npm.globalRoot();
  if (!root.ok) return failedBy(root.problem);
  const newer = { current, latest, upToDate: false as const };
  const prefix = globalPrefix({ packageRoot, name, npmRoot: root.value, platform });
  if (prefix === null) {
    const reason = `This copy runs from ${packageRoot}, and npm installs global packages into ${root.value}. Install ${latest} the way this copy was installed.`;
    return { ...newer, commands: [], reason };
  }
  const install = ["npm", "install", "-g", "--prefix", prefix, ...registryFlags];
  const shipsSkills = skillsDirectory(cli, packageRoot) !== null;
  const commands = [
    [...install, `${name}@${latest}`],
    ...(shipsSkills ? [[cli.name, "self", "skills", "install"]] : []),
  ].map((argv) => commandLine(argv, platform));
  return { ...newer, commands, reason: null };
}

/** The framework's `self update-check`, bound to the CLI and Host it serves. */
export function updateCheckCommand(scope: UpdateScope): FrameworkCommand {
  return {
    description: "Say whether a newer version is out, and which commands install it",
    output,
    execution: { effect: "read" },
    errors: ["NOT_FOUND", "UNAVAILABLE", "USER_ACTION_REQUIRED"],
    profile: "unused",
    obstacle: null,
    sendsRequests: false,
    run: async ({ signal, report }): Promise<Answer | Failed> => {
      const packageRoot = scope.host.packageRoot();
      const name = readPackageName(packageRoot);
      const version = readPackageVersion(packageRoot);
      if (packageRoot === null || name.kind !== "public" || !version.ok) {
        return onNoRegistry(name, version);
      }
      const installation = { packageRoot, name: name.name, version: version.version };
      return check(scope, installation, { signal, report });
    },
  };
}
