import type { NoReply } from "./exchange.ts";

type Unreplied = Exclude<NoReply, { readonly kind: "not-http" }>;

/** What a request without a reply came to. `mayHaveArrived` says whether the server can have handled it. A `lasting` fault is there for the next request too, and `advice` is the sentence for the person who has to mend it. */
export type Silence = { readonly mayHaveArrived: boolean; readonly what: string } & (
  | { readonly lasting: true; readonly cause: "network"; readonly advice: string }
  | { readonly lasting: false; readonly cause: "network" | "timeout" }
);

/** The server as a message names it inside a sentence: `name` alone, and `place` with its address. */
export type Named = {
  readonly name: string;
  readonly place: string;
  readonly timeoutMs: number;
};

/** Makes a sentence of one that begins with the name of a server. */
export function starting(sentence: string): string {
  return sentence.replace(/^the /u, "The ");
}

/** Says why there is no reply, the same for every request of the framework. */
export function silenceOf(noReply: Unreplied, { name, place, timeoutMs }: Named): Silence {
  switch (noReply.kind) {
    case "timeout": {
      const within = `within ${String(timeoutMs)} ms`;
      const what = noReply.reached
        ? starting(`${name} did not reply ${within}`)
        : `There was no connection to ${place} ${within}`;
      return { lasting: false, cause: "timeout", mayHaveArrived: noReply.reached, what };
    }
    case "stopped": {
      const before = noReply.reached ? "its reply arrived" : "it was sent";
      const what = `The request to ${name} was stopped before ${before}`;
      return { lasting: false, cause: "timeout", mayHaveArrived: noReply.reached, what };
    }
    case "connection-lost": {
      const what = `The connection to ${name} closed before its reply arrived (${noReply.reason})`;
      return { lasting: false, cause: "network", mayHaveArrived: true, what };
    }
    case "not-connected": {
      const what = `Cannot connect to ${place} (${noReply.reason}${noReply.peer})`;
      return { lasting: false, cause: "network", mayHaveArrived: false, what };
    }
    case "refused-by-proxy":
      return {
        lasting: true,
        cause: "network",
        mayHaveArrived: false,
        what: `A proxy did not let the request to ${place} through (status ${String(noReply.status)})`,
        advice: "Ask the user to check the proxy and what it allows",
      };
    case "not-secure":
      return {
        lasting: true,
        cause: "network",
        mayHaveArrived: noReply.reached,
        what: `Cannot make a secure connection to ${place} (${noReply.reason})`,
        advice: "Ask the user to check the URL and the certificates",
      };
  }
}
