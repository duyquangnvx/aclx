import { z } from "zod";

import { type Attempt, failed, needsPerson } from "../../envelope/attempt.ts";
import type { Obstacle } from "../../envelope/obstacle.ts";
import type { Host, NpmEnd } from "../../host/host.ts";

type Problem = Extract<
  Obstacle,
  { readonly code: "NOT_FOUND" | "UNAVAILABLE" | "USER_ACTION_REQUIRED" }
>;

type Answer = Attempt<string, Problem>;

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

/** The questions about one package that npm answers, each a process of its own that ends when `signal` is aborted. */
export type Questions = {
  readonly latest: () => Promise<Answer>;
  readonly globalRoot: () => Promise<Answer>;
};

export function questionsAbout(
  { name, registryFlags }: { readonly name: string; readonly registryFlags: readonly string[] },
  host: Host,
  signal: AbortSignal,
): Questions {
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
  return {
    latest: async () => {
      const args = [
        "view",
        "-g",
        `${name}@latest`,
        "version",
        ...ASK_THE_REGISTRY_ONCE,
        ...registryFlags,
      ];
      const answer = await ask(args);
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
