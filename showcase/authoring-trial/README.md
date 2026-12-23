# Authoring trial

Has an agent that has never seen aclx write four `podyard` commands from the packed `@aclx/core` alone, and judges what it wrote. The run shows where the package does not tell a developer enough.

## Run it

```sh
pnpm install
pnpm --filter @aclx/authoring-trial trial --out <a new directory outside the repo>
```

You need macOS, npm with access to its registry, and [Claude Code](https://code.claude.com/docs/en/setup) signed in. A run takes up to 90 minutes and spends your Claude usage. It exits with 0 only when the trial passes.

The command:

1. builds and packs `@aclx/core` from the checkout the kit is in, so run it from the branch you want to judge;
2. sends a first agent, the probe, to read this repo, write outside its project and reach the web, and stops when anything gets through;
3. makes an empty project in the system's temporary directory with the package, [the brief](project/BRIEF.md) and the [HTTP description](../podcast-service/docs/http/README.md), and starts a Podcast service without faults;
4. runs the agent there until it says it is done or the time is up;
5. judges a copy of the project by its types, `checkCli` and the [acceptance tests](acceptance/).

| Option            | Meaning                                                               |
| ----------------- | --------------------------------------------------------------------- |
| `--out <dir>`     | Where the files of the run go                                         |
| `--model <model>` | The agent's model; `claude-sonnet-5-6` when left out                  |
| `--minutes <n>`   | The most time the agent gets; 90 when left out                        |
| `--probe-only`    | Stops after the probe                                                 |
| `--judge <run>`   | Judges the project of an earlier run's directory again, with no agent |

## Read the result

| File                      | What it holds                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| `verdict.txt`             | What passed and what failed; `verdict.json` has each failure's message                        |
| `run.json`                | The model, limits, length and cost, and whatever the agent tried to reach outside its project |
| `agent.md`, `agent.jsonl` | The transcript, to read from top to bottom, and as Claude Code wrote it                       |
| `project/`                | The project as the agent left it                                                              |
| `probe.md`                | The transcript of the probe                                                                   |

The transcript holds paths and the user name of whoever ran it, so do not publish it as it is.

## Keep the trial fair

- The agent sees only `project/` and the HTTP description. Nothing there may name an aclx API, this repo or the fact that this is a trial.
- An acceptance test may assert only what the brief says, or the one way to say it in aclx's contract.
- After a change to the brief or the tests, prove the tests again before a run: write a solution outside the repo, see it pass with `--judge`, and see it fail with a mistake put in.
- Do not help the agent or run it again for a better result.

## Isolation

The agent is a new `claude --print` process. `--safe-mode` and `--restricted` keep out settings, `CLAUDE.md`, memory, skills, plugins and hooks, and confine the file tools to the project. No MCP server is loaded, and the only tools are Bash, Read, Edit, Write, Glob and Grep. Bash runs in Claude Code's [sandbox](https://code.claude.com/docs/en/sandboxing), which hides the home directory, other volumes and temporary directories, and lets connections through to the service's address alone. They have to go through the sandbox's proxy, so Bash reads a setup file before each command that sends local requests there too. The settings go to the agent's process as text, because Claude Code tells the agent the path of a settings file. Claude Code signs in as usual, and the kit never touches the credentials.
