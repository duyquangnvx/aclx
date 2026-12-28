import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { host } from "../host/host.ts";
import type { Person } from "../person/person.ts";
import { type Dialogue, type Finished, runToFiles } from "../processes/processes.ts";
import { type Project, REPO } from "../project/project.ts";
import { isUnder } from "../paths/paths.ts";
import type { Shell } from "../trials/services.ts";
import { toPerson } from "./transcript.ts";

const TOOLS = ["Bash", "Read", "Edit", "Write", "Glob", "Grep"] as const;
const SYSTEM_PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
const TEMPORARY_ROOTS = ["/tmp", "/private/tmp", "/private/var/folders"];
const PERSONAL_FILES = ["~/.gitconfig", "~/.config/git", "~/.claude"];
const SECRET_FILES = ["Read(//**/.env)", "Read(//**/.env.*)"];
const WINDOWS_VARIABLES = [
  "SystemRoot",
  "windir",
  "ComSpec",
  "PATHEXT",
  "SystemDrive",
  "ProgramFiles",
  "ProgramData",
  "HOMEDRIVE",
  "HOMEPATH",
  "USERPROFILE",
];
const ROOTS_BLOCKED_WITH_READS = ["/Users", "/home", "/root", "/Volumes", "/mnt", "/media", "/srv"];

/**
 * One agent to run. `hidden` names directories it must not read, `out` is where its settings and transcript go, and
 * `person` answers when it ends a turn; without one it has a single turn. `programs` is a directory of programs it finds.
 */
export interface Launch {
  readonly project: Project;
  readonly prompt: string;
  readonly model: string;
  readonly serviceUrls: readonly string[];
  readonly shell: Shell;
  readonly person?: Person;
  readonly programs?: string;
  readonly timeoutMs: number;
  readonly hidden: readonly string[];
  readonly out: string;
  readonly name: string;
}

export interface Launched extends Finished {
  readonly transcript: string;
}

function deniedWithoutNamingCoveredPaths(hidden: readonly string[]): readonly string[] {
  const covered = [...TEMPORARY_ROOTS, ...ROOTS_BLOCKED_WITH_READS];
  return [
    ...TEMPORARY_ROOTS,
    ...PERSONAL_FILES,
    ...hidden.filter((path) => !covered.some((root) => isUnder(path, root))),
  ];
}

function sandboxSettings(
  { project, serviceUrls, hidden }: Launch,
  scratch: string,
  proxyPort: number,
) {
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
        allowedDomains: serviceUrls.map((url) => new URL(url).host),
        strictAllowlist: true,
        allowLocalBinding: false,
        httpProxyPort: proxyPort,
      },
    },
  };
}

const UNSANDBOXED_SETTINGS = {
  permissions: {
    deny: [...SECRET_FILES, "Bash(git *)"],
    blockReadsOutsideWorkingDirectories: true,
    blockWritesOutsideWorkingDirectories: true,
  },
};

function npmVariables(scratch: string) {
  return { npm_config_cache: join(scratch, "npm"), npm_config_update_notifier: "false" };
}

function sandboxedShellSetup(scratch: string, certificateFile: string): string {
  const variables = {
    ...npmVariables(scratch),
    NODE_USE_ENV_PROXY: "1",
    NODE_EXTRA_CA_CERTS: certificateFile,
    CURL_CA_BUNDLE: certificateFile,
    SSL_CERT_FILE: certificateFile,
  };
  return Object.entries(variables)
    .map(([name, value]) => `export ${name}='${value}'\n`)
    .join("");
}

function ownFolders(scratch: string): NodeJS.ProcessEnv {
  return Object.fromEntries(
    ["APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"].map((name) => [
      name,
      join(scratch, name.toLowerCase()),
    ]),
  );
}

function unixVariables(): NodeJS.ProcessEnv {
  const user = host.variable("USER");
  return {
    HOME: homedir(),
    USER: user,
    LOGNAME: user,
    LANG: "en_US.UTF-8",
    TERM: "dumb",
    SHELL: "/bin/bash",
  };
}

function windowsVariables(scratch: string): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(WINDOWS_VARIABLES.map((name) => [name, host.variable(name)])),
    TEMP: scratch,
    TMP: scratch,
  };
}

function pathOutsideThisRepo(): readonly string[] {
  return host
    .variable("PATH")
    .split(delimiter)
    .filter((directory) => !isUnder(directory, REPO));
}

async function environment(
  { project, programs, shell }: Launch,
  scratch: string,
): Promise<NodeJS.ProcessEnv> {
  const shellFile = join(project.root, "shell-setup");
  if (shell.sandboxed) {
    const certificateFile = join(project.root, "certificate.pem");
    await writeFile(certificateFile, shell.certificate);
    await writeFile(shellFile, sandboxedShellSetup(scratch, certificateFile));
  }
  const path = shell.sandboxed ? [dirname(host.nodePath), ...SYSTEM_PATH] : pathOutsideThisRepo();
  return {
    ...(host.isWindows ? windowsVariables(scratch) : unixVariables()),
    PATH: [...(programs === undefined ? [] : [programs]), ...path].join(delimiter),
    ...(shell.sandboxed
      ? { BASH_ENV: shellFile }
      : { ...npmVariables(scratch), ...ownFolders(scratch) }),
    TMPDIR: scratch,
    CLAUDE_CODE_TMPDIR: scratch,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
}

function message(content: string): string {
  return JSON.stringify({ type: "user", message: { role: "user", content } });
}

function dialogueWith(person: Person, prompt: string): Dialogue {
  return {
    opening: message(prompt),
    hears: async (line) => {
      const { texts, turnEnded } = toPerson(line);
      for (const text of texts) person.reads(text);
      if (!turnEnded) return undefined;
      const answer = await person.answers();
      return { says: answer === null ? null : message(answer) };
    },
  };
}

/**
 * Runs a new Claude Code process in the project, signed in as the user is, that loads nothing of the user's. In the
 * sandbox it reaches only the project and the services. The README describes this isolation and what is missing without it.
 */
export async function launchAgent(launch: Launch): Promise<Launched> {
  const { project, prompt, model, timeoutMs, out, name, shell, person } = launch;
  const scratch = join(project.root, "tmp");
  await mkdir(scratch, { recursive: true });
  const settings = JSON.stringify(
    shell.sandboxed ? sandboxSettings(launch, scratch, shell.proxyPort) : UNSANDBOXED_SETTINGS,
    null,
    2,
  );
  await writeFile(join(out, `${name}-settings.json`), `${settings}\n`);
  const transcript = join(out, `${name}.jsonl`);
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
        ...(shell.sandboxed ? ["dontAsk"] : ["auto", "--permission-prompts", "none"]),
        "--tools",
        TOOLS.join(","),
        "--settings",
        settings,
        "--output-format",
        "stream-json",
        "--verbose",
        ...(person === undefined ? [prompt] : ["--input-format", "stream-json"]),
      ],
      cwd: project.directory,
      env: await environment(launch, scratch),
      timeoutMs,
      ...(person === undefined ? {} : { dialogue: dialogueWith(person, prompt) }),
    },
    transcript,
    join(out, `${name}.err.log`),
  );
  return { ...finished, transcript };
}
