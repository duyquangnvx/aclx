import type { ServerResponse } from "node:http";

/** What the person sees in the browser. It never says that they are signed in, since that is only known later. */
export type Page = { readonly status: number; readonly title: string; readonly text: string };

const GO_BACK = "You can close this page and go back to where you got the link.";

export function approved(cliName: string): Page {
  const text = `${GO_BACK} There you learn whether the sign-in worked.`;
  return { status: 200, title: `${cliName} has your approval`, text };
}

export const DENIED: Page = {
  status: 200,
  title: "The sign-in was denied",
  text: `${GO_BACK} There you can start again.`,
};

export const NOT_TAKEN: Page = {
  status: 400,
  title: "The sign-in did not work",
  text: `${GO_BACK} There you learn why.`,
};

export const NOT_STORED: Page = {
  status: 503,
  title: "Your approval was not taken",
  text: "Keep this page open, and go back to where you got the link. There you learn why. When the command waits again, load this page again.",
};

export const NOTHING_HERE: Page = {
  status: 404,
  title: "Nothing to see here",
  text: "No sign-in waits for this page. Open the newest link that you got.",
};

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
  connection: "close",
};

const STYLE =
  "body{font:1.1rem/1.5 system-ui,sans-serif;max-width:32rem;margin:20vh auto;padding:0 1.5rem}h1{font-size:1.5rem}";

/** Answers with a page that holds nothing from the request and loads nothing, not even an icon. */
export function show(response: ServerResponse, { status, title, text }: Page): void {
  response.writeHead(status, HEADERS).end(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="data:,">
<title>${title}</title>
<style>${STYLE}</style>
<h1>${title}</h1>
<p>${text}</p>
</html>
`);
}
