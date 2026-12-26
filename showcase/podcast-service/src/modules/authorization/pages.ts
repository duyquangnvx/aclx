import type { Reply } from "../http/reply.ts";

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

function escaped(text: string): string {
  return text.replace(/[&<>"]/gu, (character) => ESCAPES[character] ?? character);
}

function page(status: number, title: string, content: string): Reply {
  return {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    body: `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title}</title>
<h1>${title}</h1>
${content}
</html>
`,
  };
}

export function refusalPage(reason: string): Reply {
  return page(400, "This link does not work", `<p>${escaped(reason)}</p>`);
}

interface SignInForm {
  readonly asking: string;
  readonly userCode: string | null;
  readonly problem: string | null;
}

/** Asks for an answer to a sign-in, and for its code unless `userCode` is null; `problem` says what was wrong with the last answer. */
export function formPage({ asking, userCode, problem }: SignInForm): Reply {
  const alert = problem === null ? "" : `<p role="alert">${escaped(problem)}</p>\n`;
  const code =
    userCode === null
      ? ""
      : `<p>Approve only when the program shows this code.</p>
<p><label>Code <input name="user_code" value="${escaped(userCode)}" autocomplete="off"></label></p>
`;
  return page(
    problem === null ? 200 : 400,
    "Sign in to the Podcast service",
    `<p>${escaped(asking)} asks to sign in to your account. It will reach your Shows and Episodes.</p>
${alert}<form method="post">
${code}<p><label>Account token <input name="token" type="password" autocomplete="off"></label></p>
<button name="decision" value="approve">Approve</button>
<button name="decision" value="deny">Deny</button>
</form>`,
  );
}

export function donePage(): Reply {
  return page(200, "Answered", "<p>Close this page and go back to the program.</p>");
}

export function redirect(address: string): Reply {
  return { status: 303, headers: { location: address, "cache-control": "no-store" }, body: "" };
}
