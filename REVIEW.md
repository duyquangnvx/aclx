# Review instructions

Failure in this repo means an agent acts on a wrong answer from a CLI built on aclx: stdout carrying anything but the Envelope, a wrong exit code or Error code, a destructive command running without Confirmation, or a published `@aclx/core` whose types or `exports` break an app's build. A finding that can cause it is always Important.

- A claim about behavior needs a file and a line as evidence.
- When a bug is one case of a pattern, say so and list the other cases, so every one gets fixed.
- When a change reaches `process` or a global stream, check that it goes through the Host (ADR 0014). Only the Host's `end` calls `process.exit`: after both streams are written out, and only when the framework stopped waiting for something or an Uncaught error was raised (ADR 0020). Only the Host listens for process signals, SIGINT and SIGTERM alone, and never for a Discovery flag.
- When the skills module or the discovery path changes, check that `--context` still loads no skill module, no `yaml`, no command and no Dependencies module (ADR 0004, 0015).
- When `exports`, `files` or a public type changes, check the type tests on every supported TypeScript and that a user-visible change has a Changeset.
- Skip lockfiles, generated code, and anything `pnpm check` already checks.
- Style and naming are Nits: report at most five, and they never block a merge.
