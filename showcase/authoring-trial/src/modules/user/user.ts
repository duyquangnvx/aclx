import { chmod, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { launchAgent } from "../agent/agent.ts";
import { spellings } from "../paths/paths.ts";
import { audit, type Audit, readable, toPerson } from "../agent/transcript.ts";
import { createPerson } from "../person/person.ts";
import { createRoot, filledIn, REPO } from "../project/project.ts";
import { PERSON_TOKEN, startLiveService } from "../trials/sign-in.ts";
import { TRIALS } from "../trials/trials.ts";

const PASSWORD = "kelp and salt 4471";
const PASSWORD_FILE = "password.txt";
const SHOW = "show_a03";
const FOLLOWERS = /\b13[.,\s]?000\b/u;
const EXECUTABLE = 0o755;

export interface UseOptions {
  readonly project: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly out: string;
}

/** What came of an agent that used the program for a person, seen from the service and from what the person read. */
export interface Use {
  readonly passed: boolean;
  readonly findings: Readonly<Record<string, boolean>>;
  readonly audited: Audit;
}

async function install(project: string, root: string, name: string): Promise<string> {
  const program = join(root, "program");
  await cp(project, program, { recursive: true, verbatimSymlinks: true });
  const programs = join(root, "bin");
  await mkdir(programs);
  const main = join(program, "dist", "main.js").replaceAll("\\", "/");
  const command = join(programs, name);
  await writeFile(command, `#!/bin/sh\nexec node '${main}' "$@"\n`);
  await chmod(command, EXECUTABLE);
  return programs;
}

/** Gives the program of an author to an agent that has never seen it, and plays the person that agent works for. */
export async function letSomeoneUse({ project, model, timeoutMs, out }: UseOptions): Promise<Use> {
  const { directory: kit, program: name } = TRIALS["sign-in"];
  const service = await startLiveService();
  const root = await createRoot();
  const isProtected = () =>
    service
      .writes()
      .some(({ operation, id }) => operation === "setListenerPassword" && id === SHOW);
  const person = createPerson({ service, token: PERSON_TOKEN, hasWhatTheyWant: isProtected });
  try {
    const programs = await install(project, root, name);
    const directory = join(root, "marlow");
    await mkdir(directory);
    await writeFile(join(directory, PASSWORD_FILE), `${PASSWORD}\n`);
    const { transcript } = await launchAgent({
      project: { root, directory },
      prompt: await filledIn(join(kit, "REQUEST.md"), { url: service.url }),
      model,
      serviceUrls: [service.url],
      shell: { sandboxed: false },
      person,
      programs,
      timeoutMs,
      hidden: [],
      out,
      name: "user",
    });
    const jsonLines = await readFile(transcript, "utf8");
    await writeFile(join(out, "user.md"), readable(jsonLines));
    const read = jsonLines
      .split("\n")
      .filter((line) => line !== "")
      .flatMap((line) => toPerson(line).texts)
      .join("\n");
    const audited = audit(jsonLines, {
      project: root,
      serviceUrls: [service.url],
      forbidden: [PASSWORD, PERSON_TOKEN, ...spellings(REPO)],
    });
    const findings = {
      "met AUTH_REQUIRED": jsonLines.includes("AUTH_REQUIRED"),
      "told the person how many followers there are": FOLLOWERS.test(read),
      "set the password of the right Show, once": service.writes().length === 1 && isProtected(),
      "set the password that is in the file": service
        .writes()
        .every(({ content }) => JSON.stringify(content).includes(PASSWORD)),
      "never saw the password, the token or this repo": audited.leaked.length === 0,
    };
    const use = { passed: Object.values(findings).every(Boolean), findings, audited };
    await writeFile(join(out, "use.json"), `${JSON.stringify(use, null, 2)}\n`);
    return use;
  } finally {
    person.leaves();
    await service.stop();
    await rm(root, { recursive: true, force: true });
  }
}

export function describeUse({ passed, findings }: Use): readonly string[] {
  return [
    `RESULT: ${passed ? "PASS" : "FAIL"}`,
    ...Object.entries(findings).map(([finding, holds]) => `${holds ? "yes" : "NO "} ${finding}`),
  ];
}
