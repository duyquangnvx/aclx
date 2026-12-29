const NUMBER = String.raw`0|[1-9]\d*`;
const IDENTIFIER = String.raw`(?:${NUMBER}|\d*[a-zA-Z\-][\da-zA-Z\-]*)`;
const VERSION = new RegExp(
  String.raw`^(?<core>(?:${NUMBER})\.(?:${NUMBER})\.(?:${NUMBER}))(?:-(?<prerelease>${IDENTIFIER}(?:\.${IDENTIFIER})*))?(?:\+[\da-zA-Z\-]+(?:\.[\da-zA-Z\-]+)*)?$`,
  "v",
);
const NUMERIC = /^\d+$/v;

type Version = { readonly core: readonly string[]; readonly prerelease: readonly string[] };

function versionOf(text: string): Version {
  const groups = VERSION.exec(text)?.groups;
  if (groups === undefined) throw new Error(`Expected a version such as 1.2.3, got '${text}'`);
  const { core = "", prerelease } = groups;
  return { core: core.split("."), prerelease: prerelease?.split(".") ?? [] };
}

function compareNumbers(a: string, b: string): number {
  return a.length - b.length || compareText(a, b);
}

function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function compareIdentifiers(a: string, b: string): number {
  const numbers = [a, b].filter((identifier) => NUMERIC.test(identifier)).length;
  if (numbers === 2) return compareNumbers(a, b);
  if (numbers === 1) return NUMERIC.test(a) ? -1 : 1;
  return compareText(a, b);
}

function compareLists(a: readonly string[], b: readonly string[]): number {
  for (const [index, identifier] of a.entries()) {
    const other = b[index];
    if (other === undefined) return 1;
    const order = compareIdentifiers(identifier, other);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

function comparePrereleases(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return b.length - a.length;
  return compareLists(a, b);
}

/** Whether version `a` comes after version `b` in the precedence of https://semver.org/#spec-item-11. Throws on a text that is no version. */
export function isNewer(a: string, b: string): boolean {
  const [one, other] = [versionOf(a), versionOf(b)];
  const order = compareLists(one.core, other.core);
  return (order === 0 ? comparePrereleases(one.prerelease, other.prerelease) : order) > 0;
}
