const MS_PER_SECOND = 1000;
const SECONDS = /^\d+$/u;
const HTTP_DATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,? /u;
const ZONE = " GMT";

function timeOf(date: string): number | null {
  if (!HTTP_DATE.test(date)) return null;
  const time = Date.parse(date.endsWith(ZONE) ? date : `${date}${ZONE}`);
  return Number.isNaN(time) ? null : time;
}

/** How long a reply asks to wait, or null when it names no time that can be read. A date in any of the three forms of HTTP, of which that of asctime names no zone, counts from the reply's own `Date`, so the clock of this machine matters only for a reply without one. */
export function retryAfterMsOf(headers: Headers): number | null {
  const value = headers.get("retry-after");
  if (value === null) return null;
  if (SECONDS.test(value)) return Number(value) * MS_PER_SECOND;
  const until = timeOf(value);
  if (until === null) return null;
  const date = headers.get("date");
  // oxlint-disable-next-line eslint/no-restricted-properties -- The client is made by the app, which has no Host, and by RFC 9110, section 6.6.1, the time of receipt stands in for a missing `Date`.
  const answeredAt = timeOf(date ?? "") ?? Date.now();
  return Math.max(0, until - answeredAt);
}
