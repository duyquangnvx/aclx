# Authoring trial

Has an agent that has never seen aclx write a CLI from the packed `@aclx/core` alone, and judges what it wrote. The run shows where the package does not tell a developer enough. There are two trials:

| `--trial`  | What the agent does                                                                                                                         | Runs on                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `commands` | Writes four `podyard` commands from [a brief](commands/project/BRIEF.md)                                                                    | macOS, in a sandbox                         |
| `sign-in`  | Gives [a small CLI](sign-in/project/) Settings, a sign-in and a command with a secret field, from [another brief](sign-in/project/BRIEF.md) | Any system, [without a sandbox](#isolation) |

## Run it

```sh
pnpm install
pnpm --filter @aclx/authoring-trial trial --trial <trial> --out <a new directory outside the repo>
```

You need npm with access to its registry, and [Claude Code](https://code.claude.com/docs/en/setup) signed in. A run takes up to 90 minutes and spends your Claude usage. It exits with 0 only when the trial passes.

The command:

1. builds and packs `@aclx/core` from the checkout the kit is in, so run it from the branch you want to judge;
2. in `commands`, sends a first agent, the probe, to read this repo, write outside its project, listen on a port and reach the web and other local servers, and stops when anything gets through or the service cannot be reached;
3. makes an empty project in the system's temporary directory with the package, what the trial gives, its brief and the [HTTP description](../podcast-service/docs/http/README.md), and starts Podcast services without faults;
4. runs the agent there until it says it is done or the time is up;
5. judges a copy of the project by its types, `checkCli`, its own tests when the brief asks for them, and the acceptance tests of the trial, for [commands](commands/acceptance/) and for [sign-in](sign-in/acceptance/).

| Option            | Meaning                                                               |
| ----------------- | --------------------------------------------------------------------- |
| `--out <dir>`     | Where the files of the run go                                         |
| `--trial <trial>` | `commands` or `sign-in`; `commands` when left out                     |
| `--model <model>` | The agent's model; `claude-sonnet-5-6` when left out                  |
| `--minutes <n>`   | The most time the agent gets; 90 when left out                        |
| `--probe-only`    | Stops after the probe                                                 |
| `--judge <run>`   | Judges the project of an earlier run's directory again, with no agent |
| `--use <run>`     | Has an agent use the CLI of an earlier `sign-in` run, see below       |

## Have an agent use the CLI

`--use <run>` puts the CLI that an author finished on the `PATH` of another new agent, which gets [a person's request](sign-in/REQUEST.md) and no word about signing in. A script plays the person. It sees only what the agent writes to them, opens a sign-in link that is in it and approves, and answers when the agent ends its turn. The result is judged by what the service received and what the person could read. `use.json` holds it, and `user.md` the transcript.

## Read the result

| File                      | What it holds                                                                                                         |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `verdict.txt`             | What passed and what failed, and [what the code is about](#count-the-code); `verdict.json` has each failure's message |
| `run.json`                | The model, limits, length and cost, and whatever the agent tried to reach outside its project                         |
| `agent.md`, `agent.jsonl` | The transcript, to read from top to bottom, and as Claude Code wrote it                                               |
| `project/`                | The project as the agent left it                                                                                      |
| `probe.md`                | The transcript of the probe                                                                                           |

The transcript holds paths and the user name of whoever ran it, so do not publish it as it is.

## Count the code

The verdict also says how the project sends its requests, and how much of its code is about HTTP and about failures. This decides nothing. It is read from the files of the project and not from what the agent says, so it can compare runs: `--judge` counts an earlier one by the same rule.

**How it sends requests:** each file in `src` that calls `fetch`, or that imports `@aclx/core/http`, `undici`, or `http`, `https`, `http2`, `net` or `tls` of Node.

**Which lines count:** those of the `.ts` files in `src`, without tests, imports, comments and blank lines. A line belongs to the smallest of these parts that holds it, and a part counts as a whole:

- a statement at the top level of a file, such as a function or a type;
- in `defineCommand`, each statement at the top level of a handler. The rest of the command counts for neither;
- a list called `errors` or `refusals`, wherever it stands.

| A part is about | When it holds                                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| HTTP            | A value imported from a module above, other than `httpFail` and `HTTP_ERRORS`; `fetch`, `Request`, `Response` or `Headers`; `.status`, `.statusCode` or `.headers` of something; a number from 400 to 599                                        |
| Failures        | `fail`, `httpFail`, `HTTP_ERRORS`, `Failed`, `HttpFailure` or `outcome`; an [Error code](../../packages/core/docs/failures.md#error-codes) that an app can return, or an outcome, as a text; `throw` or `catch`; the name `errors` or `refusals` |

A declaration without any of these is a helper, and counts for what all its uses are about. A part can be about both, so **compare `about either`** and read the lines before you draw a conclusion:

- The statement with which a command asks for its request counts on neither side, since every program needs one. A handler that hands a failure to a function of its own, as in `return toFailure(reply)`, is not counted, so a client of the agent's own comes out a little too small.
- The rule goes by names, so a timeout of 500 counts as a status.
- A line is what the agent wrote on one line.

## Keep the trial fair

- The agent sees only `project/` and the HTTP description. Nothing there may name this repo or the fact that this is a trial, and no brief names the aclx feature to use.
- An acceptance test may assert only what the brief says, or the one way to say it in aclx's contract.
- The brief does not say whether a request is sent again, so a test holds for a program that does and for one that does not. An outage hits [every call](commands/acceptance/podyard.ts), and a test where only the first reply is lost takes a success as well as a failure. In both the change is made once, and no failure says that it was not made.
- After a change to the brief or the tests, prove the tests again before a run: write solutions outside the repo, one with the HTTP client of the package and one without, see both pass with `--judge`, and see each fail with a mistake put in.
- Do not help the agent or run it again for a better result.

## Isolation

The agent is a new `claude --print` process. `--safe-mode` and `--restricted` keep out settings, `CLAUDE.md`, memory, skills, plugins and hooks, and confine the file tools to the project. No MCP server is loaded, and the only tools are Bash, Read, Edit, Write, Glob and Grep. Bash runs in Claude Code's [sandbox](https://code.claude.com/docs/en/sandboxing), which hides the home directory, other volumes and temporary directories, and lets a command connect to two proxies and to nothing else: one of the kit for HTTP, and Claude Code's own for SOCKS.

**The kit's proxy passes requests for `https://podcasts.internal` on to the service and refuses every other address**, the local one of the service included. The name is made up, and only this proxy knows it. It is no loopback address, because a CLI built on aclx [sends requests for those without a proxy](../../docs/adr/0024-a-cli-uses-the-proxy-that-its-environment-names.md), and so do `curl` and others here, since the sandbox lists them in `NO_PROXY`. It is `https`, because `@aclx/core` sends no token to another machine without it. The certificate in `src/modules/gateway/tls/` is public with its key, and only the agent's shell trusts it, through a copy beside the project.

The sandbox takes the proxy through [`sandbox.network.httpProxyPort`](https://code.claude.com/docs/en/settings-reference#sandbox-network-httpproxyport), and Claude Code then leaves it to that proxy to decide which hosts HTTP requests reach. The one for SOCKS allows the made-up name alone, which leads nowhere there. No command can listen on a port, on the loopback address either.

Bash reads a setup file before each command, which has Node use the proxy for `fetch` and `http`, and has Node and `curl` trust the certificate. A command run with an empty environment knows neither. A client with an agent of its own still goes around it and reaches nothing. The settings go to the agent's process as text, because Claude Code tells the agent the path of a settings file. Claude Code signs in as usual, and the kit never touches the credentials.

**The `sign-in` trial and `--use` have no sandbox**, because it lets through no local port but the known ones, and a sign-in in the browser comes back to a new one. The file tools stay confined, and Claude Code's auto mode checks each shell command and refuses what it finds unsafe, but nothing keeps the shell inside the project. So read `run.json`: `outside` lists every call that names another path or address, and `leaked` says whether anything of this repo came up. `APPDATA` and the XDG folders lie in the project, so the CLI stores nothing with yours. Look for processes that the agent left running.
