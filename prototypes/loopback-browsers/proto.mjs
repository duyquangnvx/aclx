/* oxlint-disable -- a throwaway prototype in untyped JavaScript, which the type-aware rules cannot check */
// Throwaway prototype. Question: a person approves a sign-in while nothing listens on the loopback
// redirect port; does the browser still deliver the answer once a listener starts?
//
//   node proto.mjs <safari|firefox|chrome> <driven|plain> <http|https> <output dir>
//
// driven: over WebDriver, a click approves and a WebDriver refresh reloads.
// plain:  the browser as a person starts it, without automation; the page approves by itself and
//         the reload is a key press sent by the operating system.
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const [, , browser, how, scheme, out] = process.argv;
const HANDS_OFF_MS = 60_000;
const AFTER_RELOAD_MS = 12_000;
// Windows retries a refused connection, so there the error page takes about 4 seconds to show.
const GAP_MS = process.platform === "win32" ? 8_000 : 5_000;
const LONG_GAP_MS = 10_000;
const TRIALS = Number(process.env.TRIALS ?? 3);
const DRIVER_PORT = 4567;
const os = { darwin: "mac", linux: "linux", win32: "windows" }[process.platform];
const started = Date.now();
const log = (text) =>
  console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s ${text}`);
const seconds = (ms) => (ms === undefined ? "-" : `${(ms / 1000).toFixed(1)} s`);

await mkdir(out, { recursive: true });

const run = (file, args, limit = 15_000) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: limit }, (error, stdout, stderr) => {
      if (error)
        log(
          `  ${file} failed: ${String(stderr || error.message)
            .trim()
            .slice(0, 300)}`,
        );
      resolve(error ? undefined : stdout.trim());
    });
  });
const osascript = (...lines) =>
  run(
    "osascript",
    lines.flatMap((line) => ["-e", line]),
  );
const powershell = (script) => run("powershell", ["-NoProfile", "-Command", script], 30_000);

const screenshot = async (name) => {
  const file = join(out, `${browser}-${how}-${scheme}-${name}.png`);
  if (os === "mac") await run("screencapture", ["-x", file]);
  if (os === "linux") await run("import", ["-window", "root", file]);
  if (os === "windows")
    await powershell(
      `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${file}')`,
    );
};

// --- the two browsers' ways of being used -------------------------------------------------------

const wire = async (method, path, body, limit = 90_000) => {
  const response = await fetch(`http://localhost:${DRIVER_PORT}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
    signal: AbortSignal.timeout(limit),
  });
  const { value } = await response.json();
  if (!response.ok)
    throw new Error(`${path.split("/").at(-1)}: ${value.error}: ${value.message}`.slice(0, 300));
  return value;
};

const startDriver = async () => {
  const [file, args] = {
    safari: ["safaridriver", ["-p", String(DRIVER_PORT)]],
    firefox: [
      join(process.env.GECKOWEBDRIVER ?? "", "geckodriver"),
      ["--port", String(DRIVER_PORT)],
    ],
    chrome: [join(process.env.CHROMEWEBDRIVER ?? "", "chromedriver"), [`--port=${DRIVER_PORT}`]],
  }[browser];
  const child = spawn(file, args, { stdio: ["ignore", "inherit", "inherit"] });
  child.on("error", (error) => log(`driver: ${error.message}`));
  for (let i = 0; i < 100; i++) {
    if (await wire("GET", "/status").catch(() => undefined)) return child;
    await sleep(200);
  }
  throw new Error("the driver did not start");
};

const openDriven = async () => {
  const wanted = {
    safari: { browserName: "safari" },
    firefox: { browserName: "firefox", acceptInsecureCerts: true, pageLoadStrategy: "none" },
    chrome: { browserName: "chrome", acceptInsecureCerts: true, pageLoadStrategy: "none" },
  }[browser];
  const create = () => wire("POST", "/session", { capabilities: { alwaysMatch: wanted } });
  // The first start of Safari on a hosted Intel runner takes longer than safaridriver waits.
  const again = (error) => {
    log(`  driver: ${error.message}`);
    return create();
  };
  const { sessionId, capabilities } = await create().catch(again).catch(again);
  const at = `/session/${sessionId}`;
  const quietly = (promise) => promise.catch((error) => log(`  driver: ${error.message}`));
  return {
    version: `${capabilities.browserName} ${capabilities.browserVersion}, ${capabilities.platformName} ${capabilities.platformVersion ?? ""}`,
    async approve(link) {
      await quietly(wire("POST", `${at}/url`, { url: link }));
      for (let i = 0; i < 50; i++) {
        const button = await wire("POST", `${at}/element`, {
          using: "css selector",
          value: "button",
        }).catch(() => undefined);
        if (button) {
          await sleep(500);
          await quietly(wire("POST", `${at}/element/${Object.values(button)[0]}/click`, {}));
          return;
        }
        await sleep(200);
      }
      throw new Error("the button never showed");
    },
    async page() {
      const url = await quietly(wire("GET", `${at}/url`, undefined, 10_000));
      const text = await quietly(
        wire(
          "POST",
          `${at}/execute/sync`,
          {
            script:
              "return document.title + ' | ' + document.body.innerText.slice(0, 160).replace(/\\s+/g, ' ')",
            args: [],
          },
          10_000,
        ),
      );
      return { url, text };
    },
    reload: () => quietly(wire("POST", `${at}/refresh`)),
    close: () => quietly(wire("DELETE", at)),
  };
};

const FIREFOX = {
  mac: "/Applications/Firefox.app/Contents/MacOS/firefox",
  linux: "firefox",
  windows: "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
}[os];
// Only first-run screens and the OS trust store: nothing that changes how a page loads.
const FIREFOX_PREFS = {
  "browser.aboutwelcome.enabled": false,
  "browser.preonboarding.enabled": false,
  "browser.shell.checkDefaultBrowser": false,
  "datareporting.policy.dataSubmissionEnabled": false,
  "termsofuse.bypassNotification": true,
  "security.enterprise_roots.enabled": true,
};

// The provider runs on this machine too. A plain Firefox and Chrome are told to take its address for a
// public one, as a real provider's is, so that their rules for local network access apply.
const PLAIN_ARGS = {
  firefox: (profile, _provider, link) => [FIREFOX, ["--no-remote", "--profile", profile, link]],
  chrome: (profile, provider, link) => [
    "google-chrome",
    [
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--ignore-certificate-errors",
      `--ip-address-space-overrides=${provider}=public`,
      link,
    ],
  ],
};
// Where the buttons are on the 1280x900 screen of xvfb, where no window manager gives a window focus.
const LINUX_BUTTONS = { reload: ["127", "64"], "Try Again": ["880", "541"] };

const openPlain = async () => ({
  version: process.env.BROWSER_VERSION ?? "see the log",
  async approve(link) {
    const auto = `${link}?auto=1`;
    if (browser === "safari") {
      await run("open", ["-F", "-a", "Safari", auto]);
      return;
    }
    const profile = await mkdtemp(join(tmpdir(), "profile-"));
    await writeFile(
      join(profile, "user.js"),
      Object.entries({
        ...FIREFOX_PREFS,
        "network.lna.address_space.public.override": new URL(link).host,
      })
        .map(([name, value]) => `user_pref("${name}", ${JSON.stringify(value)});`)
        .join("\n"),
    );
    const [command, args] = PLAIN_ARGS[browser](profile, new URL(link).host, auto);
    const child = spawn(command, args, { stdio: "ignore" });
    child.on("error", (error) => log(`${browser}: ${error.message}`));
  },
  // AppleScript could ask Safari, but a prompt for permission stops it on a hosted runner.
  page: async () => ({ url: undefined, text: "see the screenshot" }),
  async reload(button) {
    if (os === "mac")
      await osascript(
        `tell application "${browser === "safari" ? "Safari" : "Firefox"}" to activate`,
        "delay 0.3",
        'tell application "System Events" to keystroke "r" using command down',
      );
    if (os === "linux") await run("xdotool", ["mousemove", ...LINUX_BUTTONS[button], "click", "1"]);
    if (os === "windows")
      await powershell(
        "Add-Type -AssemblyName Microsoft.VisualBasic,System.Windows.Forms; $p=Get-Process firefox | Where-Object MainWindowTitle | Select-Object -First 1; [Microsoft.VisualBasic.Interaction]::AppActivate($p.Id); Start-Sleep -Milliseconds 300; [System.Windows.Forms.SendKeys]::SendWait('{F5}')",
      );
  },
  async close() {
    if (browser === "safari") await run("pkill", ["-x", "Safari"]);
    else if (os === "windows") await run("taskkill", ["/IM", "firefox.exe", "/F", "/T"]);
    else await run("pkill", ["-f", "profile-"]);
    await sleep(1500);
  },
});

// --- one sign-in ---------------------------------------------------------------------------------

const freePort = async () => {
  const server = http.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
};

const page = (body) =>
  `<!doctype html><meta charset=utf-8><title>Provider</title><h1>Allow podyard?</h1>${body}`;

const trial = async ({ kind, index, listenFirst = false, reloadAtOnce = false, gap = GAP_MS }) => {
  const name = `${kind.replaceAll(" ", "-")}-${index}`;
  const port = await freePort();
  const answer = `/callback/${name}?code=c0de-${name}&state=st4te-${name}&iss=https%3A%2F%2Fprovider.example`;
  const approved = Promise.withResolvers();
  const delivered = Promise.withResolvers();
  const atProvider = [];
  const atListener = [];
  let approvedAt;
  let listeningAt;

  const handler = (request, response) => {
    if (approvedAt !== undefined)
      atProvider.push(`${request.method} ${request.url} +${seconds(Date.now() - approvedAt)}`);
    if (request.method === "POST" && request.url === "/approve") {
      approvedAt ??= Date.now();
      response.writeHead(302, { location: `http://127.0.0.1:${port}${answer}` }).end();
      approved.resolve();
    } else if (request.url.startsWith("/authorize"))
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(
          page(
            `<form method=post action=/approve><input type=hidden name=csrf value=1><button autofocus>Allow</button></form>${request.url.includes("auto") ? "<script>setTimeout(() => document.forms[0].submit(), 1500)</script>" : ""}`,
          ),
        );
    else response.writeHead(404).end();
  };
  const provider =
    scheme === "https"
      ? https.createServer(
          { key: await readFile(process.env.TLS_KEY), cert: await readFile(process.env.TLS_CERT) },
          handler,
        )
      : http.createServer(handler);
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");

  const listener = http.createServer((request, response) => {
    atListener.push(`${request.method} ${request.url} +${seconds(Date.now() - listeningAt)}`);
    if (!request.url.startsWith("/callback")) return void response.writeHead(404).end();
    response
      .writeHead(200, { "content-type": "text/html" })
      .end("<!doctype html><title>Signed in</title><h1>Signed in. You can go back.</h1>");
    delivered.resolve({ url: request.url, at: Date.now() });
  });
  listener.on("clientError", (error, socket) => {
    atListener.push(`not HTTP: ${error.code} first byte 0x${error.rawPacket?.[0]?.toString(16)}`);
    socket.destroy();
  });
  const listen = async () => {
    listener.listen(port, "127.0.0.1");
    await once(listener, "listening");
    listeningAt = Date.now();
  };

  const row = { browser, os, how, scheme, kind, index, gap: listenFirst ? undefined : gap };
  const tab = await (how === "driven" ? openDriven() : openPlain());
  try {
    row.version = tab.version;
    if (listenFirst) await listen();
    const approving = tab.approve(`${scheme}://127.0.0.1:${provider.address().port}/authorize`);
    approving.catch((error) => approved.reject(error));
    await Promise.race([
      approved.promise,
      sleep(45_000).then(() => Promise.reject(new Error("the approval never came"))),
    ]);
    if (!listenFirst) {
      // Nothing talks to the browser in a hands-off trial, except for the picture of the first one.
      await sleep(gap - 1500 - (Date.now() - approvedAt));
      if (reloadAtOnce) row.errorPage = await tab.page();
      if (index === 1) await screenshot(`${name}-error-page`);
      await sleep(Math.max(0, gap - (Date.now() - approvedAt)));
      await listen();
      row.realGap = listeningAt - approvedAt;
    }
    const wait = (ms) => Promise.race([delivered.promise, sleep(ms, undefined, { ref: false })]);
    let got;
    if (!reloadAtOnce) {
      got = await wait(listenFirst ? AFTER_RELOAD_MS : HANDS_OFF_MS);
      if (got) row.by = "itself";
    }
    if (!got && !listenFirst) {
      if (!reloadAtOnce) row.errorPage = await tab.page();
      const reloadedAt = Date.now();
      const button = reloadAtOnce ? "reload" : "Try Again";
      const reloading = tab.reload(button);
      got = await wait(AFTER_RELOAD_MS);
      if (got) {
        row.by = reloadAtOnce ? "reload" : "reload after the wait";
        row.afterReload = got.at - reloadedAt;
      }
      await Promise.race([reloading, sleep(20_000)]);
    }
    row.by ??= "NEVER";
    if (got) {
      row.afterListening = got.at - listeningAt;
      row.afterApproval = got.at - approvedAt;
      row.whole = got.url === answer;
    }
    await sleep(700);
    if (index === 1) await screenshot(`${name}-end`);
    await Promise.race([approving, sleep(5_000)]);
  } catch (error) {
    row.by = `BROKEN TRIAL: ${error.message}`;
    await screenshot(`${name}-broken`);
  } finally {
    await tab.close();
    for (const server of [provider, listener]) {
      server.close();
      server.closeAllConnections();
    }
  }
  row.atProvider = atProvider;
  row.atListener = atListener;
  log(`RESULT ${JSON.stringify(row)}`);
  return row;
};

const driver = how === "driven" ? await startDriver() : undefined;
const rows = [];
try {
  for (let index = 1; index <= TRIALS; index++)
    rows.push(await trial({ kind: "listener first", index, listenFirst: true }));
  for (let index = 1; index <= TRIALS; index++)
    rows.push(await trial({ kind: "reload", index, reloadAtOnce: true }));
  for (let index = 1; index <= TRIALS; index++)
    rows.push(await trial({ kind: "hands off", index }));
  if (browser === "chrome")
    for (let index = 1; index <= TRIALS; index++)
      rows.push(await trial({ kind: "hands off long gap", index, gap: LONG_GAP_MS }));
} finally {
  driver?.kill();
}

const table = [
  `### ${browser} on ${os}, ${how}, ${scheme} provider: ${rows[0].version}`,
  "",
  "| Case | # | Delivered by | After the listener started | After the reload | Whole query | Address of the error page | Requests at the provider after the approval |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ...rows.map(
    (row) =>
      `| ${row.kind} | ${row.index} | ${row.by} | ${seconds(row.afterListening)} | ${seconds(row.afterReload)} | ${row.whole ?? "-"} | ${row.errorPage?.url ?? "-"} | ${row.atProvider.join("<br>") || "none"} |`,
  ),
  "",
].join("\n");
console.log(table);
await writeFile(join(out, `${browser}-${os}-${how}-${scheme}.md`), table);
await writeFile(
  join(out, `${browser}-${os}-${how}-${scheme}.json`),
  JSON.stringify(rows, undefined, 2),
);
process.exit(0);
