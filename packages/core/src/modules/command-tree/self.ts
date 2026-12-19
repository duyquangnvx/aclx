import type { Cli } from "../definition/define.ts";
import type { Host } from "../host/host.ts";
import { type Commands, GROUP } from "./tree.ts";

const SKILL_COMMANDS = ["install", "status", "uninstall"] as const;

export const SELF = "self";

/** The framework's own `self` group, as a root command tree; each skills command loads the skills Module only when it runs. */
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
        skills: {
          [GROUP]: true,
          description: "Install this CLI's skills into every agent harness",
          commands: skills,
        },
      },
    },
  };
}
