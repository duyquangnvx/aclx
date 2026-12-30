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

These pages are in the package, in `node_modules/@aclx/core/docs/`, and describe the version that is installed. Read those that your change is about:

- [commands.md](docs/commands.md): input, flags, what a command may change, a dry run, secrets, groups
- [failures.md](docs/failures.md): which Error code, which `outcome`, which next command
- [collections.md](docs/collections.md): return a list, page by page
- [settings.md](docs/settings.md): read values such as a service's address from variables and Profiles
- [dependencies.md](docs/dependencies.md): wire the CLI together, and give handlers an API client or a database
- [http.md](docs/http.md): send requests to an HTTP service, and report what went wrong
- [signing-in.md](docs/signing-in.md): require a sign-in, and get its token
- [files.md](docs/files.md): take, return or upload a file or an image
- [runs.md](docs/runs.md): what runs when, work that goes on after the command, `--timeout` and Ctrl+C, a proxy
- [testing.md](docs/testing.md): test commands, and check the whole CLI
- [publishing.md](docs/publishing.md): the binary, docs, a changelog and skills for agents, install and upgrade

The types are the reference for names, options and arguments. Start at [dist/index.d.ts](dist/index.d.ts), [dist/http.d.ts](dist/http.d.ts) and [dist/testing.d.ts](dist/testing.d.ts).

After you upgrade `@aclx/core`, read in [CHANGELOG.md](CHANGELOG.md) only the versions above the one you had. They say what changed and what your code has to change with it.

## Point agents to the docs

Put this in the `AGENTS.md` beside your `package.json`, so that every agent that works on your CLI reads the docs of the installed version:

```md
Before you write code that uses `@aclx/core`, read `node_modules/@aclx/core/README.md` and the pages it lists for what you are changing. They describe the installed version.
```
