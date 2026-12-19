import type { Cli, Commands } from "../definition/define.ts";
import type { Host } from "../host/host.ts";

const SKILL_COMMANDS = ["install", "status", "uninstall"] as const;

export const SELF = "self";

/** The framework's own commands under `self`, keyed by Command path; each loads the skills Module only when it runs. */
export function selfCommands(cli: Cli, host: Host): Commands {
  return Object.fromEntries(
    SKILL_COMMANDS.map((name) => [
      `${SELF} skills ${name}`,
      async () => {
        const { skillCommand } = await import("../skills/commands.ts");
        const command = skillCommand(name, { cli, host });
        return { input: command.input, default: command };
      },
    ]),
  );
}
