const CAPITAL = /\p{Lu}/gv;
const DOUBLE_CAPITAL = /\p{Lu}{2}/v;
const LEADING_CAPITAL = /^\p{Lu}/v;

export type KeyFault = "leading-capital" | "unsplittable";

/** What keeps the words of a key from being told apart by its capitals, or null for a sound key. */
export function keyFault(key: string): KeyFault | null {
  if (LEADING_CAPITAL.test(key)) return "leading-capital";
  return DOUBLE_CAPITAL.test(key) || key.includes("_") || key.includes("-") ? "unsplittable" : null;
}

/** The flag a key becomes, without its dashes: each capital turns into `-` and its lower case. */
export function flagOf(key: string): string {
  return key.replaceAll(CAPITAL, (capital) => `-${capital.toLowerCase()}`);
}
