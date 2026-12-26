import type { Secrets } from "../binding/secrets.ts";
import { tokenVariable } from "../definition/auth.ts";
import { type Refusal, Refused } from "../envelope/refusal.ts";
import type { Host } from "../host/host.ts";
import { variableIn } from "../workspace/variable.ts";

const ACCESS_TOKEN = /^[\u0020-\u007e]+$/v;

/** The sign-in of one Run: `refusal` says why there is none, and `token`, for the app, then rejects with it. */
export type SignIn = {
  readonly refusal: Refusal | null;
  readonly token: () => Promise<string>;
};

function mayGoUnused<T>(ask: () => Promise<T>): () => Promise<T> {
  return () => {
    const asked = ask();
    asked.catch(() => {});
    return asked;
  };
}

function refused(variable: string, problem: string): SignIn {
  const message = `This command needs a sign-in, and ${variable} ${problem}. Ask the user to set it to an access token`;
  const refusal: Refusal = { code: "AUTH_REQUIRED", message, details: null };
  return {
    refusal,
    token: mayGoUnused(async () => {
      throw new Refused(refusal);
    }),
  };
}

/** Signs a Run in with the token in the CLI's variable, whose value the framework then writes nowhere. */
export function signIn(cliName: string, env: Host["env"], secrets: Secrets): SignIn {
  const variable = tokenVariable(cliName);
  const token = variableIn(env, variable);
  if (token === undefined) return refused(variable, "is not set");
  secrets.note(token);
  if (!ACCESS_TOKEN.test(token)) {
    return refused(variable, "holds a character that no access token has, such as a line break");
  }
  return { refusal: null, token: async () => token };
}
