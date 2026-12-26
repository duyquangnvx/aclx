import { z } from "zod";

import { waitsForPerson } from "../definition/auth.ts";
import type { LoadedCommand } from "../definition/define.ts";
import type { Failed } from "../envelope/fail.ts";
import { pending, type Pending } from "../envelope/pending.ts";
import { suggestion } from "../envelope/suggestion.ts";
import { openProfiles } from "../settings/profiles.ts";
import { type Written, writtenSchema } from "../settings/settings.ts";
import type { Attempt } from "../settings/store.ts";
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
  targetOf,
  variableWins,
} from "./signing.ts";
import { accessTokenSchema } from "./tokens.ts";
import { openWaiting, type Waiting } from "./waiting.ts";

const FIRST_PROFILE = "default";

const FINISH = "self auth finish";

const tokenField = accessTokenSchema.describe("The access token");

const waitingSchema = z.object({
  profile: z.string(),
  server: writtenSchema,
  link: z.string().describe("What the user opens, on any device, to approve"),
  shortLink: z.string().describe("The same page for typing, which asks for the code"),
  code: z.string().describe("What the user compares with the code on the page, or types there"),
  expiresAt: z.iso.datetime().describe("Until when the user can approve"),
});

type WaitsForPerson = Pending<z.output<typeof waitingSchema>>;

function shown(profile: string, { server, approval }: Omit<Waiting, "id">): WaitsForPerson {
  const { link, shortLink, code, expiresAt } = approval;
  const data = {
    profile,
    server,
    link,
    shortLink,
    code,
    expiresAt: new Date(expiresAt).toISOString(),
  };
  return pending(data, suggestion(FINISH, {}, profile));
}

const WITH_TOKEN = {
  description: "Sign in with an access token, which the Profile keeps for later commands",
  input: { token: tokenField },
  output: signedInSchema,
  cli: { secret: ["token"] },
};

const WITH_PERSON = {
  description: "Start to sign in, and get the link and the code to show the user",
  output: waitingSchema,
};

const WITH_EITHER = {
  ...WITH_TOKEN,
  description: `${WITH_PERSON.description}, or sign in with an access token at once`,
  input: { token: tokenField.optional() },
  output: z.union([waitingSchema, signedInSchema]),
};

type Offered = Pick<LoadedCommand, "description" | "input" | "output" | "cli">;

function offered({ cli: { auth } }: AuthScope): Offered {
  if (!waitsForPerson(auth.methods)) return WITH_TOKEN;
  return auth.methods.includes("token") ? WITH_EITHER : WITH_PERSON;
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

  const holdServer = async (
    profile: string,
    server: Written,
    held: boolean,
  ): Promise<Attempt<unknown>> =>
    held ? { ok: true, value: null } : profiles.change(profile, { [auth.server]: server });

  const storeToken = async (
    profile: string,
    signIn: SignIn,
    held: boolean,
    signal: AbortSignal,
  ): Promise<Failed | null> => {
    const taken = await signIns.turn(profile, signal);
    if (!taken.ok) return failedBy(taken.problem);
    using turn = taken.value;
    const holds = await holdServer(profile, signIn.server, held);
    if (!holds.ok) return failedBy(holds.problem);
    const kept = await turn.keep(signIn);
    if (!kept.ok) return failedBy(kept.problem, held ? "not_applied" : "partial");
    const stopped = await waitingSignIns.forget(profile);
    return stopped.ok ? null : failedBy(stopped.problem, "partial");
  };

  return {
    ...offered(scope),
    execution: { effect: "write", idempotency: "natural" },
    errors: ["AMBIGUOUS", "NOT_FOUND", "USER_ACTION_REQUIRED", "UNAVAILABLE"],
    profile: "stored",
    ...(refusal === null ? {} : { refusal }),
    run: async (args): Promise<SignedIn | WaitsForPerson | Failed> => {
      const { input, profile: choice = NO_PROFILE, signal, report, secrets } = args;
      const { token } = z.object(WITH_EITHER.input).parse(input);
      const target = await targetOf(scope, choice);
      if (!target.ok) return failedBy(target.problem);
      const { server, held, options } = target.value;
      if (options.clientSecret !== undefined) secrets?.note(options.clientSecret);
      const profile = profileIn(choice) ?? FIRST_PROFILE;

      if (token !== undefined) {
        const signIn = { server, token, account: null, grant: null };
        const failed = await storeToken(profile, signIn, held, signal);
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
      if (found.value !== null && found.value.end === null) {
        const { waiting } = found.value;
        const spent = await signIns.cameFrom(profile, waiting.id);
        if (!spent.ok) return failedBy(spent.problem);
        const same = waiting.server === server && waiting.provider.clientId === options.clientId;
        if (same && spent.value === null) return shown(profile, waiting);
      }
      const offer = await offerOf(options, signal);
      if (!offer.ok) return failedBy(offer.problem);
      const started = await startDevice(offer.value, clock, signal);
      if (!started.ok) return failedBy(started.problem);
      secrets?.note(started.value.deviceCode);
      const holds = await holdServer(profile, server, held);
      if (!holds.ok) return failedBy(holds.problem);
      const waiting = { server, provider: offer.value.provider, approval: started.value };
      const kept = await waitingSignIns.start(profile, waiting);
      return kept.ok
        ? shown(profile, waiting)
        : failedBy(kept.problem, held ? "not_applied" : "partial");
    },
  };
}
