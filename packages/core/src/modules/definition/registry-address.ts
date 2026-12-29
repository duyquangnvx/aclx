import { z } from "zod";

export const USABLE_ADDRESS =
  "an http or https address without a user, a query or a character that a shell reads";

const WebAddress = z.url({ protocol: /^https?$/v, normalize: true });
const SAFE_WITHOUT_QUOTES = /^[\w.~\-:\/%@]+$/v;

/** The address of a registry in its normalized form, or null when a command cannot name it as one word in every shell, or it holds a password. */
export function usableAddress(declared: unknown): string | null {
  const parsed = WebAddress.safeParse(declared);
  if (!parsed.success) return null;
  const { href, username, password } = new URL(parsed.data);
  const isPlain = username === "" && password === "" && SAFE_WITHOUT_QUOTES.test(href);
  return isPlain ? href : null;
}

/** The `installRegistry` of a CLI in its normalized form; throws for one that no command can name. The error leaves the address out, which may hold a password. */
export function checkedInstallRegistry(declared: string): string {
  const address = usableAddress(declared);
  if (address !== null) return address;
  throw new TypeError(`defineCli() expected installRegistry to be ${USABLE_ADDRESS}`);
}
