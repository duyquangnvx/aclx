import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { type Attempt, failed, needsPerson, type Unusable } from "../envelope/attempt.ts";
import { because } from "../settings/store.ts";
import { pause } from "./clock.ts";
import { approved, DENIED, NOT_STORED, NOT_TAKEN, NOTHING_HERE, type Page, show } from "./pages.ts";
import type { Issuer, ProviderProblem } from "./provider.ts";

const LOOPBACK = "127.0.0.1";
const ANY_PORT = 0;

const LOOK_AGAIN_MS = 250;
const TIME_TO_SHOW_MS = 1000;
const TIME_TO_PROVE_MS = 1000;
const LISTEN_AGAIN_MS = 1000;
const TRIES_TO_LISTEN = 2;

const NONCE_HEADER = "sign-in-nonce";
const PROOF_HEADER = "sign-in-proof";

/** What an answer of the authorization server has to match. `verifier` is the one of PKCE, which only the processes of the user know. */
export type Expected = {
  readonly redirectUri: string;
  readonly state: string;
  readonly verifier: string;
  readonly issuer: Issuer | null;
};

/** What the browser brought, or that another program has the port where it would arrive. */
export type Answer =
  | { readonly kind: "code"; readonly code: string }
  | { readonly kind: "refused"; readonly problem: Unusable }
  | { readonly kind: "denied" | "failed" | "otherServer" | "portTaken" };

const REQUEST_ERRORS: ReadonlySet<string> = new Set([
  "invalid_request",
  "unauthorized_client",
  "unsupported_response_type",
  "invalid_scope",
]);

function answerFor(error: string): Answer {
  if (error === "access_denied") return { kind: "denied" };
  if (error === "server_error" || error === "temporarily_unavailable") return { kind: "failed" };
  const said = REQUEST_ERRORS.has(error) ? `'${error}'` : "an error that OAuth does not define";
  const message = `The sign-in server refused the link with ${said}. Ask the user to report it to whoever maintains this CLI or that server`;
  return { kind: "refused", problem: needsPerson(message) };
}

function comesFrom(issuer: Issuer | null, named: readonly string[]): boolean {
  if (issuer === null) return true;
  return named.length === 0 ? !issuer.inAnswers : named.every((id) => id === issuer.id);
}

function answerIn({ redirectUri, state, issuer }: Expected, asked: IncomingMessage): Answer | null {
  const { method, url = "", headers } = asked;
  const [path = "", ...query] = url.split("?");
  const origin = `http://${String(headers.host)}`;
  if (method !== "GET" || origin !== new URL(redirectUri).origin) return null;
  const parameters = new URLSearchParams(query.join("?"));
  const given = (name: string): readonly string[] =>
    parameters.getAll(name).filter((value) => value !== "");
  const [stateGiven, ...otherStates] = given("state");
  if (stateGiven !== state || otherStates.length > 0) return null;
  if (`${origin}${path}` !== redirectUri || !comesFrom(issuer, given("iss"))) {
    return { kind: "otherServer" };
  }
  const [error] = given("error");
  if (error !== undefined) return answerFor(error);
  const [code, ...otherCodes] = given("code");
  return code === undefined || otherCodes.length > 0 ? null : { kind: "code", code };
}

function pageOf(cliName: string, answer: Answer, kept: Kept): Page {
  if (!kept.ok) return NOT_STORED;
  if (kept.value === "over") return NOTHING_HERE;
  if (answer.kind === "denied") return DENIED;
  return answer.kind === "code" ? approved(cliName) : NOT_TAKEN;
}

async function problemToListen(server: Server, port: number): Promise<string | null> {
  server.listen({ host: LOOPBACK, port, exclusive: true });
  try {
    await once(server, "listening");
    return null;
  } catch (cause) {
    return because(cause);
  }
}

async function close(server: Server): Promise<void> {
  const closed = once(server, "close");
  server.close();
  server.closeAllConnections();
  await closed;
}

/** Lets the system choose a port on the loopback address, which is free again when this resolves. */
export async function freePort(): Promise<Attempt<number>> {
  const server = createServer();
  const problem = await problemToListen(server, ANY_PORT);
  if (problem !== null) {
    const message = `Could not open a port on ${LOOPBACK} ${problem}, where the answer of the browser arrives. Ask the user to allow it`;
    return failed(needsPerson(message));
  }
  const address = server.address();
  await close(server);
  if (address === null || typeof address === "string") {
    throw new TypeError(`Expected a server on ${LOOPBACK} to have a port`);
  }
  return { ok: true, value: address.port };
}

/** The address that the browser goes back to from a server, which that server has registered: the same for every sign-in there, except for the port. */
export function redirectUriAt(port: number, server: string): string {
  const { host } = new URL(server);
  const segment = host.replace("[", "%5B").replace("]", "%5D");
  return `http://${LOOPBACK}:${port}/callback/${segment}`;
}

function proofOf({ verifier }: Expected, nonce: string): string {
  return createHmac("sha256", verifier).update(nonce).digest("base64url");
}

async function isAnotherFinish(expected: Expected, signal: AbortSignal): Promise<boolean> {
  const nonce = randomUUID();
  try {
    const { headers, body } = await fetch(new URL("/", expected.redirectUri), {
      headers: { [NONCE_HEADER]: nonce },
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIME_TO_PROVE_MS)]),
    });
    await body?.cancel();
    return headers.get(PROOF_HEADER) === proofOf(expected, nonce);
  } catch {
    return false;
  }
}

type Kept = Attempt<"kept" | "over", ProviderProblem>;

type Heard = Attempt<null, ProviderProblem>;

type Listening = {
  readonly cliName: string;
  readonly signal: AbortSignal;
  readonly goesOn: () => Promise<boolean>;
  readonly keep: (answer: Answer) => Promise<Kept>;
};

const NOTHING_HEARD: Heard = { ok: true, value: null };

function heardIn(answer: Answer, kept: Kept): Heard {
  if (!kept.ok) return kept;
  const isRefused = kept.value === "kept" && answer.kind === "refused";
  return isRefused ? failed(answer.problem) : NOTHING_HEARD;
}

type First = { readonly answer: Answer; readonly kept: Promise<Kept> };

async function untilShown(pages: ReadonlySet<Promise<void>>): Promise<void> {
  const timeUp = new AbortController();
  const latest = pause(TIME_TO_SHOW_MS, timeUp.signal).then(() => {
    timeUp.abort();
  });
  while (pages.size > 0 && !timeUp.signal.aborted) await Promise.race([latest, ...pages]);
  timeUp.abort();
}

async function hear(server: Server, expected: Expected, listening: Listening): Promise<Heard> {
  const { cliName, signal, goesOn, keep } = listening;
  const pages = new Set<Promise<void>>();
  const answered = Promise.withResolvers<null>();
  const heard: { first: First | null } = { first: null };

  const respond = async (asked: IncomingMessage, response: ServerResponse): Promise<void> => {
    const over = new Promise<void>((resolve) => {
      response.once("close", resolve);
    });
    const nonce = asked.headers[NONCE_HEADER];
    if (typeof nonce === "string") response.setHeader(PROOF_HEADER, proofOf(expected, nonce));
    const answer = answerIn(expected, asked);
    if (answer === null) {
      show(response, NOTHING_HERE);
    } else {
      const first = (heard.first ??= { answer, kept: keep(answer) });
      answered.resolve(null);
      show(response, pageOf(cliName, first.answer, await first.kept));
    }
    await over;
  };

  server.on("request", (asked, response) => {
    const page = respond(asked, response);
    pages.add(page);
    page.then(() => pages.delete(page), answered.reject);
  });

  const watch = async (): Promise<null> => {
    while (!signal.aborted && (await goesOn())) await pause(LOOK_AGAIN_MS, signal);
    return null;
  };

  try {
    await Promise.race([answered.promise, watch()]);
    for (;;) {
      const { first } = heard;
      const result = first === null ? NOTHING_HEARD : heardIn(first.answer, await first.kept);
      await untilShown(pages);
      if (heard.first === first) return result;
    }
  } finally {
    await close(server);
  }
}

/**
 * Waits at the redirect address for the answer to a sign-in, until `goesOn` says that nobody needs it any more or the
 * signal is aborted. `keep` stores the answer before the person sees a page about it, also when the signal is aborted
 * meanwhile, and says `over` when nobody waits for it any more. While another `finish` listens for the same sign-in,
 * this only waits for a moment, so that the caller can look at the files again.
 */
export async function hearAnswer(expected: Expected, listening: Listening): Promise<Heard> {
  const { signal, keep } = listening;
  const port = Number(new URL(expected.redirectUri).port);
  for (let tries = 1; !signal.aborted; tries += 1) {
    const server = createServer();
    if ((await problemToListen(server, port)) === null) return hear(server, expected, listening);
    const isShared = await isAnotherFinish(expected, signal);
    if (!isShared && !signal.aborted && tries === TRIES_TO_LISTEN) {
      const answer: Answer = { kind: "portTaken" };
      return heardIn(answer, await keep(answer));
    }
    await pause(LISTEN_AGAIN_MS, signal);
    if (isShared) break;
  }
  return NOTHING_HEARD;
}
