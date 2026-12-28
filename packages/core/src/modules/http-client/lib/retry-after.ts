const MS_PER_SECOND = 1000;
const SECONDS = /^\d+$/u;
const HTTP_DATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,? /u;
const ZONE = " GMT";

function timeOf(date: string): number | null {
  if (!HTTP_DATE.test(date)) return null;
  const time = Date.parse(date.endsWith(ZONE) ? date : `${date}${ZONE}`);
  return Number.isNaN(time) ? null : time;
}

/** How long a reply asks to wait, or null when it names no time that can be read. A date in any of the three forms of HTTP, of which that of asctime names no zone, counts from the reply's own `Date`, so the clock of this machine does not matter. */
export function retryAfterMsOf(headers: Headers): number | null {
  const value = headers.get("retry-after");
  if (value === null) return null;
  if (SECONDS.test(value)) return Number(value) * MS_PER_SECOND;
  const until = timeOf(value);
  if (until === null) return null;
  return Math.max(0, until - (timeOf(headers.get("date") ?? "") ?? Date.now()));
}
