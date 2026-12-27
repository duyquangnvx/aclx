import { z } from "zod";

import { waitingMethods } from "../definition/auth.ts";
import type { LoadedCommand } from "../definition/define.ts";
import { type AnyInvalidInput, fail, type Failed } from "../envelope/fail.ts";
import { pending, type Pending } from "../envelope/pending.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { openProfiles } from "../settings/profiles.ts";
import { writtenSchema } from "../settings/settings.ts";
import type { Attempt } from "../settings/store.ts";
import { startBrowser } from "./browser.ts";
import { clockOf } from "./clock.ts";
import { startDevice } from "./device.ts";
import { offerOf } from "./provider.ts";
import { openSignIns, type SignIn } from "./sign-ins.ts";
import {
  type AuthScope,
  failedBy,
  identified,
  NO_PROFILE,
  profileIn,
  type SignedIn,
  signedInSchema,
  type Target,
  targetOf,
  variableWins,
} from "./signing.ts";
import { accessTokenSchema } from "./tokens.ts";
import { openWaiting, secretsOf, type Waiting } from "./waiting.ts";

const FIRST_PROFILE = "default";

const FINISH = "self auth finish";

const tokenField = accessTokenSchema.describe("The access token");

const EXPIRES_AT = z.iso.datetime().describe("Until when the user can approve");

const browserSchema = z.object({
  profile: z.string(),
  server: writtenSchema,
  link: z.string().describe("What the user opens, on the machine that runs this CLI, to approve"),
  instructions: z.string().describe("What to tell the user with the link"),
  expiresAt: EXPIRES_AT,
});

const deviceSchema = z.object({
  profile: z.string(),
  server: writtenSchema,
  link: z.string().describe("What the user opens, on any device, to approve"),
  shortLink: z.string().describe("The same page for typing, which asks for the code"),
  code: z.string().describe("What the user compares with the code on the page, or types there"),
  expiresAt: EXPIRES_AT,
});

type Waits = z.output<typeof browserSchema> | z.output<typeof deviceSchema>;

type WaitsForPerson = Pending<Waits>;

function instructionsFor(cliName: string): string {
  return `Open the link in a browser on the machine that runs ${cliName}. If the browser shows an error after the approval, reload that page while '${cliName} ${FINISH}' waits`;
}

function dataOf(
  cliName: string,
  profile: string,
  { server, approval }: Omit<Waiting, "id">,
): Waits {
  const expiresAt = new Date(approval.expiresAt).toISOString();
  const { link } = approval;
  if (approval.method === "browser") {
    return { profile, server, link, instructions: instructionsFor(cliName), expiresAt };
  }
  const { shortLink, code } = approval;
  return { profile, server, link, shortLink, code, expiresAt };
}

type Offered = Pick<LoadedCommand, "description" | "input" | "output" | "cli">;

const WITH_TOKEN: Offered = {
  description: "Sign in with an access token, which the Profile keeps for later commands",
  input: { token: tokenField },
  output: signedInSchema,
  cli: { secret: ["token"] },
};

const WAITING = {
  browser: { output: browserSchema, get: "the link" },
  device: { output: deviceSchema, get: "the link and the code" },
};

const inputSchema = z.object({
  token: tokenField.optional(),
  method: z.enum(["browser", "device"]).optional(),
});

function offered({ cli: { auth } }: AuthScope): Offered {
  const methods = waitingMethods(auth.methods);
  const [first, ...others] = methods;
  if (first === undefined) return WITH_TOKEN;
  const start = `Start to sign in, and get ${WAITING[first].get} to show the user`;
  const outputs = methods.map((method) => WAITING[method].output);
  const help = `How the user signs in; '${first}' when left out`;
  const input = others.length === 0 ? {} : { method: z.enum(methods).optional().describe(help) };
  if (!auth.methods.includes("token")) {
    return { description: start, input, output: z.union(outputs) };
  }
  return {
    description: `${start}, or sign in with an access token at once`,
    input: { ...input, token: tokenField.optional() },
    output: z.union([...outputs, signedInSchema]),
    cli: { secret: ["token"] },
  };
}

/** `self auth login`: stores the token it is given, or else starts the first method that waits for a person. */
export function loginCommand(scope: AuthScope): LoadedCommand {
  const { cli, host } = scope;
  const { name, settings, auth } = cli;
  const clock = clockOf(host);
  const profiles = openProfiles({ name, settings }, host);
  const signIns = openSignIns(cli, host);
  const waitingSignIns = openWaiting(name, host, clock);
  const refusal = variableWins(scope);
  const methods = waitingMethods(auth.methods);

  const shown = (profile: string, waiting: Omit<Waiting, "id">): WaitsForPerson =>
    pending(dataOf(name, profile, waiting), suggestion(FINISH, {}, profile));

  const holdServer = async (
    profile: string,
    toStore: Target["toStore"],
  ): Promise<Attempt<unknown>> =>
    toStore === null ? { ok: true, value: null } : profiles.change(profile, toStore);

  const storeToken = async (
    profile: string,
    signIn: SignIn,
    toStore: Target["toStore"],
    signal: AbortSignal,
  ): Promise<Failed | null> => {
    const taken = await signIns.turn(profile, signal);
    if (!taken.ok) return failedBy(taken.problem);
    using turn = taken.value;
    const holds = await holdServer(profile, toStore);
    if (!holds.ok) return failedBy(holds.problem);
    const kept = await turn.keep(signIn);
    if (!kept.ok) return failedBy(kept.problem, toStore === null ? "not_applied" : "partial");
    const stopped = await waitingSignIns.forget(profile);
    return stopped.ok ? null : failedBy(stopped.problem, "partial");
  };

  return {
    ...offered(scope),
    execution: { effect: "write", idempotency: "natural" },
    errors: ["AMBIGUOUS", "NOT_FOUND", "USER_ACTION_REQUIRED", "UNAVAILABLE"],
    profile: "stored",
    ...(refusal === null ? {} : { refusal }),
    run: async (args): Promise<SignedIn | WaitsForPerson | Failed | AnyInvalidInput> => {
      const { input, profile: choice = NO_PROFILE, signal, report, secrets } = args;
      const { token, method: chosen } = inputSchema.parse(input);
      if (token !== undefined && chosen !== undefined) {
        const message = "cannot be combined with --token-file, which signs in at once";
        return fail("INVALID_INPUT", { issues: [{ path: ["method"], message }] });
      }
      const method = chosen ?? methods[0];
      const target = await targetOf(scope, choice);
      if (!target.ok) return failedBy(target.problem);
      const { server, toStore, options } = target.value;
      if (options.clientSecret !== undefined) secrets?.note(options.clientSecret);
      const profile = profileIn(choice) ?? FIRST_PROFILE;

      if (token !== undefined) {
        const signIn = { server, token, account: null, grant: null };
        const failed = await storeToken(profile, signIn, toStore, signal);
        if (failed !== null) return failed;
        const { identify } = options;
        return identified({ profile, signIn, signIns, identify, signal, report });
      }

      const taken = await signIns.turn(profile, signal);
      if (!taken.ok) return failedBy(taken.problem);
      using untilStarted = new DisposableStack();
      untilStarted.use(taken.value);
      const found = await waitingSignIns.find(profile);
      if (!found.ok) return failedBy(found.problem);
      const live = found.value?.end === null && found.value.code === null;
      if (found.value !== null && live) {
        const { waiting } = found.value;
        const spent = await signIns.cameFrom(profile, waiting.id);
        if (!spent.ok) return failedBy(spent.problem);
        const same =
          waiting.server === server &&
          waiting.provider.clientId === options.clientId &&
          waiting.approval.method === method;
        if (same && spent.value === null) return shown(profile, waiting);
      }
      const offer = await offerOf(options, signal);
      if (!offer.ok) return failedBy(offer.problem);
      const started =
        method === "browser"
          ? await startBrowser(offer.value, clock)
          : await startDevice(offer.value, clock, signal);
      if (!started.ok) return failedBy(started.problem);
      for (const secret of secretsOf(started.value)) secrets?.note(secret);
      const holds = await holdServer(profile, toStore);
      if (!holds.ok) return failedBy(holds.problem);
      const waiting = { server, provider: offer.value.provider, approval: started.value };
      const kept = await waitingSignIns.start(profile, waiting);
      return kept.ok
        ? shown(profile, waiting)
        : failedBy(kept.problem, toStore === null ? "not_applied" : "partial");
    },
  };
}
