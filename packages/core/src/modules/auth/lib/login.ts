import { z } from "zod";

import { waitingMethods } from "../../definition/auth.ts";
import type { FrameworkCommand } from "../../definition/framework-command.ts";
import { failedBy } from "../../envelope/attempt.ts";
import { type AnyInvalidInput, fail, type Failed } from "../../envelope/fail.ts";
import { pending, type Pending } from "../../envelope/pending.ts";
import { suggestion } from "../../envelope/suggestion.ts";
import { chosenProfile } from "../../profiles/profiles.ts";
import { writtenSchema } from "../../settings/settings.ts";
import { openSignIns, type Started } from "../sign-ins.ts";
import {
  type AuthScope,
  identified,
  type SignedIn,
  signedInSchema,
  targetOf,
  variableWins,
} from "./signing.ts";
import { accessTokenSchema } from "./tokens.ts";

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

function dataOf(cliName: string, profile: string, { server, approval }: Started): Waits {
  const expiresAt = new Date(approval.expiresAt).toISOString();
  const { link } = approval;
  if (approval.method === "browser") {
    return { profile, server, link, instructions: instructionsFor(cliName), expiresAt };
  }
  const { shortLink, code } = approval;
  return { profile, server, link, shortLink, code, expiresAt };
}

type Offered = Pick<FrameworkCommand, "description" | "input" | "output" | "cli">;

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
export function loginCommand(scope: AuthScope): FrameworkCommand {
  const { cli, host } = scope;
  const { name, auth } = cli;
  const signIns = openSignIns(cli, host);
  const obstacle = variableWins(scope);
  const methods = waitingMethods(auth.methods);

  return {
    ...offered(scope),
    execution: { effect: "write", idempotency: "natural" },
    errors: ["NOT_FOUND", "USER_ACTION_REQUIRED", "UNAVAILABLE"],
    profile: "stored",
    obstacle,
    sendsRequests: true,
    run: async (args): Promise<SignedIn | WaitsForPerson | Failed | AnyInvalidInput> => {
      const { input, profile: choice, signal, report, secrets } = args;
      const { token, method: chosen } = inputSchema.parse(input);
      if (token !== undefined && chosen !== undefined) {
        const message = "cannot be combined with --token-file, which signs in at once";
        return fail("INVALID_INPUT", { issues: [{ path: ["method"], message }] });
      }
      const method = chosen ?? methods[0];
      const target = await targetOf(scope, choice);
      if (!target.ok) return failedBy(target.problem);
      const { clientSecret, identify } = target.value.options;
      if (clientSecret !== undefined) secrets.note(clientSecret);
      const profile = chosenProfile(choice) ?? FIRST_PROFILE;
      const signing = { profile, target: target.value, secrets, signal };

      if (token !== undefined) {
        const stored = await signIns.store({ ...signing, token });
        if (!stored.ok) return failedBy(stored.problem.obstacle, stored.problem.outcome);
        return identified({ profile, signIn: stored.value, signIns, identify, signal, report });
      }
      if (method === undefined) {
        throw new TypeError("Expected a token, since no method of the CLI waits for a person");
      }
      const started = await signIns.start({ ...signing, method });
      if (!started.ok) return failedBy(started.problem.obstacle, started.problem.outcome);
      return pending(dataOf(name, profile, started.value), suggestion(FINISH, {}, profile));
    },
  };
}
