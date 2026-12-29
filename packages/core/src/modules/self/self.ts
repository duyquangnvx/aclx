import type { Shape } from "../binding/binding.ts";
import { SELF } from "../command-tree/names.ts";
import { type Commands, GROUP } from "../command-tree/tree.ts";
import { waitsForPerson } from "../definition/auth.ts";
import type { Cli } from "../definition/define.ts";
import type { Host } from "../host/host.ts";
import type { ProfileScope } from "../profiles/commands.ts";

const PROFILE_COMMANDS = ["set", "list", "show", "bind", "unbind", "delete"] as const;
const AUTH_COMMANDS = ["login", "finish", "logout"] as const;
const SKILL_COMMANDS = ["install", "status", "uninstall"] as const;

async function authOf(
  { name, auth }: Cli,
  settings: Shape,
  host: Host,
): Promise<ProfileScope["auth"]> {
  if (auth === undefined) return null;
  const { openSignIns } = await import("../auth/sign-ins.ts");
  return { signIns: openSignIns({ name, settings, auth }, host), server: auth.server };
}

function profileGroup(cli: Cli, host: Host): Commands {
  const { settings } = cli;
  if (settings === undefined) return {};
  const commands = Object.fromEntries(
    PROFILE_COMMANDS.map((name) => [
      name,
      async () => {
        const { profileCommand } = await import("../profiles/commands.ts");
        const { openProfiles } = await import("../profiles/profiles.ts");
        const profiles = openProfiles({ name: cli.name, settings }, host);
        const auth = await authOf(cli, settings, host);
        const command = profileCommand(name, { settings, profiles, auth });
        return { input: command.input, default: command };
      },
    ]),
  );
  const description = "Keep the settings of each server or account under a name";
  return { profile: { [GROUP]: true, description, commands } };
}

function authGroup(cli: Cli, host: Host): Commands {
  const { name: cliName, settings, auth } = cli;
  if (settings === undefined || auth === undefined) return {};
  const twoCalls = waitsForPerson(auth.methods);
  const names = AUTH_COMMANDS.filter((name) => name !== "finish" || twoCalls);
  const commands = Object.fromEntries(
    names.map((name) => [
      name,
      async () => {
        const { authCommand } = await import("../auth/commands.ts");
        const command = authCommand(name, { cli: { name: cliName, settings, auth }, host });
        return { input: command.input, default: command };
      },
    ]),
  );
  const description = "Sign in to the service, and out again";
  return { auth: { [GROUP]: true, description, commands } };
}

/** The framework's own `self` group, as a root command tree: `profile` only for a CLI with Settings, `auth` only for one that declares it, with `finish` when a method waits for a person. Each command loads its Module only when it runs. */
export function selfCommands(cli: Cli, host: Host): Commands {
  const skills = Object.fromEntries(
    SKILL_COMMANDS.map((name) => [
      name,
      async () => {
        const { skillCommand } = await import("../skills/commands.ts");
        const command = skillCommand(name, { cli, host });
        return { input: command.input, default: command };
      },
    ]),
  );
  return {
    [SELF]: {
      [GROUP]: true,
      description: "The framework's own commands",
      commands: {
        ...authGroup(cli, host),
        ...profileGroup(cli, host),
        skills: {
          [GROUP]: true,
          description: "Install this CLI's skills into every agent harness",
          commands: skills,
        },
        "update-check": async () => {
          const { updateCheckCommand } = await import("../update/update-check.ts");
          const command = updateCheckCommand({ cli, host });
          return { input: command.input, default: command };
        },
      },
    },
  };
}
