# The docs ship in the package, and an app's `AGENTS.md` points to them

`@aclx/core` ships its README and `docs/`, so an agent that writes a CLI reads about the version that is installed. The README gives two sentences for the app's `AGENTS.md` that name them. Docs in the package with a pointer in `AGENTS.md` are a _common pattern_, as in [Next.js](https://nextjs.org/docs/app/guides/ai-agents) and [Convex](https://docs.convex.dev/ai). aclx writes no file of the app, neither when it is installed nor from a command, which is an _aclx choice_.

The package ships its `CHANGELOG.md` too, as the [AI SDK](https://github.com/vercel/ai/blob/main/packages/ai/package.json) does, since an agent that upgrades an app has only `node_modules` to learn from what a new version breaks. npm adds a README to every package and a changelog only when `files` names it. The README, and not the sentences for `AGENTS.md`, leads to it, and says to read only the versions above the old one: the file grows with every release, and no task needs all of it.

An agent that writes a CLI reads nearly all of the docs before it writes a line, so every sentence is paid for in every task. They state each fact once, and leave out what the types, `checkCli` or the message of a failure say.

The pages are divided by what a change needs, and not by the parts of the framework, which is an _aclx choice_. The list in the README has three groups: what every command needs, what a command needs when it returns a list, moves a file or starts long work, and what is done once for each CLI. Code that is written together is shown together, so the Settings, the client and the factory share a page. A fact that holds for every command stands in the first group, even when it matters most in another. The examples use the HTTP client, since nearly every command sends a request.

## Evidence

Agents wrote CLIs with the packed `@aclx/core` in December 2026, judged by tests they did not see. The numbers are small, so they show what does not get worse, not how much something gains.

- **Length.** Eight runs of the [authoring trial](../../showcase/authoring-trial/README.md) on `claude-sonnet-5-6` passed, four with docs of 172 KB and four with 83 KB. A run read 71 KB of docs instead of 136 on average, and used 9% fewer tokens for its context. Its cost and its time stayed about the same.
- **What a cut costs.** An agent that misses a fact looks for it in the compiled JavaScript. After the first cut a run read 39 KB of that instead of 12. Whether Settings can do without Profiles, which keys `--idempotency-key` takes and what `logout` does to a token from a file came back into the docs for this reason, and a run then read 31 KB.
- **Division.** Agents on `claude-sonnet-5-6` did four kinds of task with the docs before and after they were divided by what a change needs. The runs in the table all passed. Agents read about as much of the docs, since an agent that adds one command opens the pages on connecting and testing too, but less compiled JavaScript:

  | Task                         | Runs, before and after | Docs, KB | JavaScript, KB |
  | ---------------------------- | ---------------------- | -------- | -------------- |
  | Add a command to a CLI       | 6 and 3                | 49 to 53 | 28 to 11       |
  | Write four commands          | 2 and 2                | 66 to 64 | 31 to 29       |
  | Add Settings and a sign-in   | 2 and 2                | 75 to 66 | 31 to 1        |
  | Add commands that move files | 2 and 2                | 82 to 72 | 55 to 8        |

- **What an example costs.** Agents copy the examples, and what these leave open they guess. A sign-in example that built a client of its own, beside the one of the commands, sent two of two runs after a type that is not exported. A sentence that advised to return a long text as a file, which no decision backs, made one run fail its tests. The first was changed and the second removed, and new runs passed.
- **The pointer.** Twelve agents added a command to a CLI that uses aclx already, on `claude-sonnet-5-6` and `claude-haiku-5-5`, half of them with the two sentences in `AGENTS.md`. All passed the same 80 tests, and all read the docs: the imports lead there. The pointer costs 174 bytes and is for an agent that does not look, so it is worth copying, and not worth a mechanism that writes it.

## Considered Options

- **A `postinstall` script that writes the pointer.** pnpm [runs no script of a dependency that the project has not allowed](https://pnpm.io/settings/build), and fails the install until someone decides. It would also change files of everyone who installs the package.
- **A command that writes it**, as `next dev` and `npx convex ai-files install` do. aclx has no command for developers: the binary of an app is run by its users, in projects of theirs. A command that creates a new project could write the pointer, and there is none yet.
- **A skill for developers.** In [an evaluation of Vercel](https://vercel.com/blog/agents-md-outperforms-skills-in-our-agent-evals), docs behind a skill passed as many tasks as no docs, 53%, and 79% when `AGENTS.md` told the agent to use the skill. An index in `AGENTS.md` passed all.
- **The list of pages in `AGENTS.md`**, as in that evaluation. The copy of an app would name the pages of the version it was made with. The README of the installed version has the list.

## Consequences

- The two sentences are copied into repositories that aclx cannot change, so the README stays at the root of the package and keeps the list of pages. A page may move or go.
- A page of the docs changes with the behaviour it describes, and a fact moves out when a type, `checkCli` or a message starts to say it.
- Before a large change to the docs, run the authoring trial with the old and the new ones, and compare what the agents read as well as what they passed.
- The docs of an app are something else: they are for the agents that use it, and `--context` names them ([ADR 0010](0010-shipped-resources-are-declared-on-the-cli-and-read-at-runtime.md)).
