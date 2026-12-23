import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { host } from "../host/host.ts";
import { type Finished, runToFiles } from "../processes/processes.ts";
import type { Project } from "../project/project.ts";

const TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep"] as const;
const SYSTEM_PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
const TEMPORARY_ROOTS = ["/tmp", "/private/tmp", "/private/var/folders"];
const PERSONAL_FILES = ["~/.gitconfig", "~/.config/git", "~/.claude"];
const ROOTS_BLOCKED_WITH_READS = ["/Users", "/home", "/root", "/Volumes", "/mnt", "/media", "/srv"];

/** One agent to run. `hidden` names directories it must not read, and `out` is where its settings and transcript go. */
export interface Launch {
  readonly project: Project;
  readonly prompt: string;
  readonly model: string;
  readonly serviceUrl: string;
  readonly timeoutMs: number;
  readonly hidden: readonly string[];
  readonly out: string;
  readonly name: string;
}

export interface Launched extends Finished {
  readonly transcript: string;
}

function isUnder(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

function deniedWithoutNamingCoveredPaths(hidden: readonly string[]): readonly string[] {
  const covered = [...TEMPORARY_ROOTS, ...ROOTS_BLOCKED_WITH_READS];
  return [
    ...TEMPORARY_ROOTS,
    ...PERSONAL_FILES,
    ...hidden.filter((path) => !covered.some((root) => isUnder(path, root))),
  ];
}

function settingsFor({ project, serviceUrl, hidden }: Launch, scratch: string): object {
  const nodeDirectory = dirname(host.nodePath);
  return {
    permissions: {
      allow: ["Bash", "Edit", "Write", "Read"],
      blockReadsOutsideWorkingDirectories: true,
      blockWritesOutsideWorkingDirectories: true,
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      filesystem: {
        denyRead: deniedWithoutNamingCoveredPaths(hidden),
        allowRead: [
          project.root,
          nodeDirectory,
          join(nodeDirectory, "..", "lib", "node_modules", "npm"),
        ],
        allowWrite: [scratch],
      },
      network: {
        allowedDomains: [new URL(serviceUrl).host],
        strictAllowlist: true,
        allowLocalBinding: false,
      },
    },
  };
}

function shellSetup(scratch: string): string {
  return [
    `export npm_config_cache='${join(scratch, "npm")}'`,
    "export npm_config_update_notifier=false",
    "export NODE_USE_ENV_PROXY=1",
    "unset NO_PROXY no_proxy",
    "",
  ].join("\n");
}

/**
 * Runs a new Claude Code process in the project, signed in as the user is. It loads no settings,
 * CLAUDE.md, memory, skills, plugins or MCP servers, has no web tools, and its file tools and its shell
 * reach only the project and the service. A setup file that Bash reads before each command sends local
 * requests through the sandbox's proxy, its only way to the service. The settings go in as text, since the
 * agent is told the path of a settings file.
 */
export async function launchAgent(launch: Launch): Promise<Launched> {
  const { project, prompt, model, timeoutMs, out, name } = launch;
  const scratch = join(project.root, "tmp");
  await mkdir(scratch, { recursive: true });
  const shellFile = join(project.root, "shell-setup");
  await writeFile(shellFile, shellSetup(scratch));
  const settings = JSON.stringify(settingsFor(launch, scratch), null, 2);
  await writeFile(join(out, `${name}-settings.json`), `${settings}\n`);
  const transcript = join(out, `${name}.jsonl`);
  const user = host.variable("USER");
  const finished = await runToFiles(
    {
      command: host.program("claude"),
      args: [
        "--print",
        "--model",
        model,
        "--safe-mode",
        "--restricted",
        "--setting-sources",
        "",
        "--strict-mcp-config",
        "--disable-slash-commands",
        "--no-chrome",
        "--no-session-persistence",
        "--permission-mode",
        "dontAsk",
        "--tools",
        TOOLS.join(","),
        "--settings",
        settings,
        "--output-format",
        "stream-json",
        "--verbose",
        prompt,
      ],
      cwd: project.directory,
      env: {
        HOME: homedir(),
        USER: user,
        LOGNAME: user,
        LANG: "en_US.UTF-8",
        TERM: "dumb",
        SHELL: "/bin/bash",
        PATH: [dirname(host.nodePath), ...SYSTEM_PATH].join(delimiter),
        BASH_ENV: shellFile,
        TMPDIR: scratch,
        CLAUDE_CODE_TMPDIR: scratch,
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
      },
      timeoutMs,
    },
    transcript,
    join(out, `${name}.err.log`),
  );
  return { ...finished, transcript };
}
