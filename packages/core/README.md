# @aclx/core

A TypeScript framework for command line programs that AI agents call through a shell. You declare each command: its input, its result, what it changes and how it can fail. The framework turns that into flags, `--help`, a JSON contract, confirmation, dry runs, paging and files.

Each call writes one line of JSON, the **Envelope**. A success goes to stdout with exit code 0. A failure goes to stderr, with an Error code from a fixed list and advice on what to do next.

## Install

```sh
npm install @aclx/core zod
```

You need Node.js `^24.16.0 || >=26.1.0`, zod `^4.5.0`, and TypeScript 5.9 or newer with `strict` and `"module": "nodenext"`. The package is ESM only, so your `package.json` needs `"type": "module"`.

## A first CLI

A CLI is a definition, a file that runs it, and one module for each command.

```ts
// src/cli.ts
import { defineCli } from "@aclx/core";

export const cli = defineCli({
  name: "slug",
  commands: { make: async () => import("./commands/make.js") },
});

declare module "@aclx/core" {
  interface Register {
    cli: typeof cli;
  }
}
```

```ts
// src/main.ts
import { run } from "@aclx/core";

import { cli } from "./cli.js";

await run(cli);
```

```ts
// src/commands/make.ts
import { defineCommand } from "@aclx/core";
import { z } from "zod";

export const input = {
  text: z.string().min(1).describe("The text to turn into a slug"),
};

export default defineCommand({
  description: "Turn a text into a slug for a URL",
  input,
  output: z.object({ slug: z.string() }),
  execution: { effect: "read" },
  cli: { positional: ["text"] },
  run: ({ input: { text } }) => ({ slug: text.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-") }),
});
```

Compile it and run it:

```text
$ node dist/main.js make "Hello World"
{"ok":true,"data":{"slug":"hello-world"},"meta":{"runId":"019b3f0c-...","durationMs":4,"warnings":[]}}

$ node dist/main.js make
{"ok":false,"error":{"code":"INVALID_INPUT","message":"Invalid input for make","outcome":"not_started","recovery":{"strategy":"correct_input"},"issues":[{"path":["text"],"kind":"missing","message":"Missing argument <text>"}]},"meta":{...}}
```

The first line is on stdout and the second on stderr. `node dist/main.js make --help` describes the command, and `--schema` gives its contract as JSON Schemas.

Every command module needs both exports: the command as `default`, and as `input` the same object it passes to `defineCommand`. The `declare module` block gives `next()` and `testCli()` the types of your commands.

## Docs

These pages are in the package, in `node_modules/@aclx/core/docs/`. They say what the types cannot: what happens when a command runs.

| Page                                    | Read it to                                                                                                                                                                         |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [commands.md](docs/commands.md)         | Declare a command's input, flags, arguments, Examples and groups                                                                                                                   |
| [runs.md](docs/runs.md)                 | See what runs when and where output goes; add `plan`, `confirm`, a key or `pending`; obey `--timeout` and Ctrl+C; work behind a proxy                                              |
| [failures.md](docs/failures.md)         | Report a failure with `fail()`: which Error code, which `outcome`, which next command; also after several changes over HTTP, and from errors of a form of its own                  |
| [collections.md](docs/collections.md)   | Return a list, page by page, and know how `--all` and the size limit work                                                                                                          |
| [settings.md](docs/settings.md)         | Read values such as a service's address from variables and Profiles, checked and typed                                                                                             |
| [signing-in.md](docs/signing-in.md)     | Require a sign-in for the commands that act on an account, let a person approve it in the browser, with a code on another device or with a token, and get the token in the factory |
| [dependencies.md](docs/dependencies.md) | Give handlers an API client or a database                                                                                                                                          |
| [http.md](docs/http.md)                 | Send requests to an HTTP service, read the reply with a schema, and report what went wrong with the right Error code, and whether a write was made                                 |
| [uploads.md](docs/uploads.md)           | Send a file, a form or bytes to an HTTP service                                                                                                                                    |
| [files.md](docs/files.md)               | Take a file or an image as input, or return one                                                                                                                                    |
| [testing.md](docs/testing.md)           | Test commands in process with `testCli`, and check the whole CLI with `checkCli`                                                                                                   |
| [publishing.md](docs/publishing.md)     | Publish the CLI with a binary, and with docs, a changelog and skills that agents can find                                                                                          |

The types are the reference for names, options and arguments. Start at [dist/index.d.ts](dist/index.d.ts), [dist/http.d.ts](dist/http.d.ts) and [dist/testing.d.ts](dist/testing.d.ts).

If agents work on your CLI, put this line in its `AGENTS.md`:

```md
Before you write code that uses `@aclx/core`, read `node_modules/@aclx/core/README.md` and the page in `node_modules/@aclx/core/docs/` for what you are changing.
```
