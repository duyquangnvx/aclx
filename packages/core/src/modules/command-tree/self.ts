import type { Cli } from "../definition/define.ts";
import type { Host } from "../host/host.ts";
import { type Commands, GROUP } from "./tree.ts";

const PROFILE_COMMANDS = ["set", "list", "show", "bind", "unbind", "delete"] as const;
const SKILL_COMMANDS = ["install", "status", "uninstall"] as const;

export const SELF = "self";

function profileGroup(cli: Cli, host: Host): Commands {
  const { settings } = cli;
  if (settings === undefined) return {};
  const commands = Object.fromEntries(
    PROFILE_COMMANDS.map((name) => [
      name,
      async () => {
        const { profileCommand } = await import("../settings/commands.ts");
        const { openProfiles } = await import("../settings/profiles.ts");
        const profiles = openProfiles({ name: cli.name, settings }, host);
        const command = profileCommand(name, { settings, profiles });
        return { input: command.input, default: command };
      },
    ]),
  );
  const description = "Keep the settings of each server or account under a name";
  return { profile: { [GROUP]: true, description, commands } };
}

/** The framework's own `self` group, as a root command tree: `profile` only for a CLI with Settings. Each command loads its Module only when it runs. */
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
        ...profileGroup(cli, host),
        skills: {
          [GROUP]: true,
          description: "Install this CLI's skills into every agent harness",
          commands: skills,
        },
      },
    },
  };
}
