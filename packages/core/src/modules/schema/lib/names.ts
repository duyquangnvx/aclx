const LAST_CONTROL_CHARACTER = 0x1f;

type Unsafe =
  | ""
  | `${string}/${string}`
  | `${string}\\${string}`
  | `${string}..${string}`
  | `.${string}`;

/** A literal Artifact name, or the reason it is rejected; a non-literal `string` is checked at runtime. */
export type SafeName<N extends string> = N extends Unsafe
  ? "An Artifact name must not be empty, contain / or \\ or .., or start with ."
  : N;

function hasControlCharacter(name: string): boolean {
  for (let index = 0; index < name.length; index++) {
    if (name.charCodeAt(index) <= LAST_CONTROL_CHARACTER) return true;
  }
  return false;
}

function isSafeName(name: string): boolean {
  return (
    name !== "" &&
    !name.startsWith(".") &&
    !name.includes("/") &&
    !name.includes("\\") &&
    !name.includes("..") &&
    !name.includes(":") &&
    !hasControlCharacter(name)
  );
}

export function assertSafeName(name: string, where: string): void {
  if (!isSafeName(name)) {
    throw new TypeError(
      `${where} expected an Artifact name without /, \\, .., :, control characters or a leading ., got '${name}'`,
    );
  }
}
