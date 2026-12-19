import type { DiscoveryEnvelope, Envelope } from "../envelope/envelope.ts";

type Checked = {
  readonly stdout: string;
  readonly envelope: Envelope | DiscoveryEnvelope | null;
  readonly thrown?: unknown;
};

type FailureOf<R extends Checked> = Extract<NonNullable<R["envelope"]>, { readonly ok: false }>;

type CodeOf<R extends Checked> = FailureOf<R>["error"]["code"];

function described(result: Checked): string {
  const { envelope } = result;
  if (envelope === null) return `no Envelope (stdout: ${JSON.stringify(result.stdout)})`;
  if (envelope.ok) return "a success Envelope";
  const { code, message } = envelope.error;
  const thrown = result.thrown instanceof Error ? ` (thrown: ${result.thrown.message})` : "";
  return `${code}: ${message}${thrown}`;
}

function article(code: string): string {
  return /^[AEIOU]/v.test(code) ? "an" : "a";
}

/** Throws a plain `Error` unless the result holds a success Envelope, and narrows it to one. */
export function assertOk<R extends Checked>(
  result: R,
): asserts result is R & { readonly envelope: Extract<R["envelope"], { readonly ok: true }> } {
  if (result.envelope?.ok === true) return;
  throw new Error(`Expected a success Envelope, got ${described(result)}`);
}

/** Throws a plain `Error` unless the result holds a failure with `code`, and narrows its error to that code. */
export function assertFail<R extends Checked, C extends CodeOf<R>>(
  result: R,
  code: C,
): asserts result is R & {
  readonly envelope: FailureOf<R> & {
    readonly error: Extract<FailureOf<R>["error"], { readonly code: C }>;
  };
} {
  const { envelope } = result;
  if (envelope?.ok === false && envelope.error.code === code) return;
  throw new Error(`Expected ${article(code)} ${code} failure, got ${described(result)}`);
}
