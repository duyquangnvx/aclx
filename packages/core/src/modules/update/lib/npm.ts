import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { type Attempt, failed, needsPerson } from "../../envelope/attempt.ts";
import { CLEANUP_FAILED, type Warning } from "../../envelope/envelope.ts";
import type { Obstacle } from "../../envelope/obstacle.ts";
import type { Host, NpmEnd } from "../../host/host.ts";
import { removed } from "../../workspace/workspace.ts";

type Problem = Extract<
  Obstacle,
  { readonly code: "NOT_FOUND" | "UNAVAILABLE" | "USER_ACTION_REQUIRED" }
>;

type Answer = Attempt<string, Problem>;

const CACHE_PREFIX = "aclx-npm-cache-";
const UNKNOWN_PACKAGE = "E404";
const TIMEOUT = /TIMEOUT|^ETIMEDOUT$/v;
const NO_ANSWER_FROM_THE_SERVER = /^E(?:5\d\d|429)$/v;
const NO_CONNECTION: ReadonlySet<string> = new Set([
  "EAI_AGAIN",
  "ECONNABORTED",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "FETCH_ERROR",
]);

const NpmError = z.object({ error: z.object({ code: z.string(), summary: z.string() }) });
const NpmVersion = z.union([z.string(), z.tuple([z.string()]).transform(([version]) => version)]);

const ASK_THE_REGISTRY_ONCE = ["--json", "--offline=false", "--fetch-retries=0"];

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (thrown) {
    if (thrown instanceof SyntaxError) return undefined;
    throw thrown;
  }
}

function unavailableCause(code: string): "timeout" | "upstream" | "network" | null {
  if (TIMEOUT.test(code)) return "timeout";
  if (NO_ANSWER_FROM_THE_SERVER.test(code)) return "upstream";
  return NO_CONNECTION.has(code) ? "network" : null;
}

type Ended = Extract<NpmEnd, { readonly kind: "ended" }>;

function needsChange(words: string): Problem {
  return needsPerson(
    `npm could not ask the registry, and its configuration or sign-in may need a change. npm says: ${words}`,
  );
}

function problemOf(name: string, { stdout, stderr }: Ended): Problem {
  const parsed = NpmError.safeParse(json(stdout));
  if (!parsed.success) return needsChange(stderr.trim());
  const { code, summary } = parsed.data.error;
  if (code === UNKNOWN_PACKAGE) {
    const message = `The registry does not know the package ${name}. A private package looks the same to someone who is not signed in to its registry. npm says: ${summary}`;
    return { code: "NOT_FOUND", message, details: null };
  }
  const cause = unavailableCause(code);
  if (cause === null) return needsChange(`${summary} (${code})`);
  const message = `npm got no answer from the registry: ${summary}`;
  return { code: "UNAVAILABLE", message, details: { cause } };
}

type Asking = {
  readonly name: string;
  readonly registryFlags: readonly string[];
  readonly host: Host;
  readonly signal: AbortSignal;
  readonly report: (warning: Warning) => void;
};

/** The questions about one package that npm answers, each a process of its own that ends when `signal` is aborted. */
export type Questions = {
  readonly latest: () => Promise<Answer>;
  readonly globalRoot: () => Promise<Answer>;
};

async function withEmptyFolder<T>(
  { host, report }: Asking,
  work: (folder: string) => Promise<T>,
): Promise<T> {
  await mkdir(host.tmpdir, { recursive: true });
  const folder = await mkdtemp(join(host.tmpdir, CACHE_PREFIX));
  try {
    return await work(folder);
  } finally {
    if (!(await removed(folder, true))) report(CLEANUP_FAILED);
  }
}

export function questionsAbout(asking: Asking): Questions {
  const { name, registryFlags, host, signal } = asking;
  const ask = async (args: readonly string[]): Promise<Answer> => {
    const end = await host.npm(args, signal);
    if (end.kind === "absent") {
      const message = `This CLI runs on ${end.node}, which has no npm beside it to ask the registry with. Install a Node.js that comes with npm.`;
      return failed(needsPerson(message));
    }
    return end.exitCode === 0
      ? { ok: true, value: end.stdout.trim() }
      : failed(problemOf(name, end));
  };
  const question = ["view", "-g", `${name}@latest`, "version", ...ASK_THE_REGISTRY_ONCE];
  return {
    latest: async () => {
      const answer = await withEmptyFolder(asking, async (cache) =>
        ask([...question, `--cache=${cache}`, ...registryFlags]),
      );
      if (!answer.ok) return answer;
      if (answer.value === "") {
        const message = `The registry has no version of ${name} that is tagged latest`;
        return failed({ code: "NOT_FOUND", message, details: null });
      }
      return { ok: true, value: NpmVersion.parse(json(answer.value)) };
    },
    globalRoot: async () => ask(["root", "-g", "--json"]),
  };
}
