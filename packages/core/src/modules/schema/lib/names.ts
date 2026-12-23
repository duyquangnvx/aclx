const LAST_CONTROL_CHARACTER = 0x1f;

const FORBIDDEN_CHARACTERS = ["/", "\\", ":", "*", "?", '"', "<", ">", "|"] as const;

const PORT_DIGITS = [
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "\u00b9",
  "\u00b2",
  "\u00b3",
] as const;

type PortDigit = (typeof PORT_DIGITS)[number];

type Device = "CON" | "PRN" | "AUX" | "NUL" | `COM${PortDigit}` | `LPT${PortDigit}`;

const DEVICES: ReadonlySet<string> = new Set<Device>([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...PORT_DIGITS.flatMap((digit) => [`COM${digit}`, `LPT${digit}`] as const),
]);

const TRAILING_SPACES = / +$/v;

type Misplaced = "" | `.${string}` | `${string}..${string}` | `${string}.` | `${string} `;

type Forbidden = `${string}${(typeof FORBIDDEN_CHARACTERS)[number]}${string}`;

/** A literal Artifact name, or the reason it is rejected; a non-literal `string` is checked at runtime. */
export type SafeName<N extends string> = N extends Forbidden
  ? 'An Artifact name must not contain / \\ : * ? " < > or |'
  : N extends Misplaced
    ? "An Artifact name must not be empty, contain .., start with a . or end with a space or a ."
    : Uppercase<N> extends Device | `${Device}.${string}`
      ? "An Artifact name must not be CON, PRN, AUX, NUL, COM1 to COM9 or LPT1 to LPT9, with or without an extension: Windows reserves them"
      : N;

function hasControlCharacter(name: string): boolean {
  for (let index = 0; index < name.length; index++) {
    if (name.charCodeAt(index) <= LAST_CONTROL_CHARACTER) return true;
  }
  return false;
}

function deviceNamedBy(name: string): string | undefined {
  const [stem = ""] = name.split(".", 1);
  const device = stem.replace(TRAILING_SPACES, "").toUpperCase();
  return DEVICES.has(device) ? device : undefined;
}

function brokenRule(name: string): string | undefined {
  if (name === "") return "that is not empty";
  if (name.startsWith(".")) return "that does not start with a .";
  if (hasControlCharacter(name) || FORBIDDEN_CHARACTERS.some((char) => name.includes(char))) {
    return `without ${FORBIDDEN_CHARACTERS.join(" ")} or control characters`;
  }
  if (name.includes("..")) return "without ..";
  if (name.endsWith(" ") || name.endsWith(".")) return "that does not end with a space or a .";
  const device = deviceNamedBy(name);
  if (device === undefined) return undefined;
  return `other than ${device}, which Windows reserves with or without an extension`;
}

/** Throws on a name that some supported system refuses, whatever the current one; Windows' rules are the strictest: https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file */
export function assertSafeName(name: string, where: string): void {
  const rule = brokenRule(name);
  if (rule !== undefined) {
    throw new TypeError(`${where} expected an Artifact name ${rule}, got '${name}'`);
  }
}
