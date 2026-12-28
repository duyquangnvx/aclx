/** An address without its credentials, query and fragment, any of which can hold a secret. */
export function shownAddress({ origin, pathname }: URL): string {
  return `${origin}${pathname}`;
}

/** Checks the address that every path is added to, and returns it without a slash at its end. */
export function baseAddress(url: string): string {
  const base = URL.parse(url);
  const isUsable =
    base !== null &&
    /^https?:$/u.test(base.protocol) &&
    [base.username, base.password, base.search, base.hash].every((part) => part === "");
  if (isUsable) return shownAddress(base).replace(/\/+$/u, "");
  throw new TypeError(
    "createHttpClient() expected url to be an http or https address without credentials, a query or a fragment",
  );
}

export type Query = Readonly<Record<string, string | number | undefined>>;

function encodedSegment(segment: string): string {
  if (/^\.{0,2}$/u.test(segment) || !segment.isWellFormed()) {
    throw new TypeError(
      `A request expected each segment of its path to be text other than '', '.' and '..', got ${JSON.stringify(segment)}. Check an ID in the input schema of the command`,
    );
  }
  return encodeURIComponent(segment);
}

/** The address of a request, whose path a URL parser leaves as it is: it would drop the segments `.` and `..` (RFC 3986, section 5.2.4). */
export function requestAddress(base: string, path: readonly string[], query: Query): URL {
  const address = new URL([base, ...path.map(encodedSegment)].join("/"));
  const given = Object.entries(query).flatMap(([name, value]) =>
    value === undefined ? [] : [[name, String(value)]],
  );
  address.search = new URLSearchParams(given).toString();
  return address;
}
