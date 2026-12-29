# The framework says what upgrades a CLI and never runs it

Every CLI has `<bin> self update-check`. It asks the registry for the version tagged `latest`, compares it with the one that runs, and gives the commands that install the newer one. It changes nothing. The agent runs the commands, so its harness and the person see `npm install -g` itself, with the package, the version and the folder it writes to, and can allow or refuse exactly that. Behind a `self update` they would see only the name of the CLI, while npm replaces files that every project on the machine uses. That the framework never runs them is an _aclx choice_. There is no `self setup` either: a CLI is installed with `npm install -g <package>` and `<bin> self skills install`.

## Considered Options

- **`self update`, which runs the package manager.** _Common pattern_, but one of tools that own their installation or make an exception for the rest. [uv](https://docs.astral.sh/uv/getting-started/installation/#upgrading-uv) updates itself only when its own installer put it there, and otherwise leaves it to the package manager. [pnpm](https://pnpm.io/cli/self-update) installs itself into its own folder, and leaves the global copy alone under Homebrew and Corepack. [Claude Code](https://code.claude.com/docs/en/setup#update-manually) has `claude update` for its own installer, and gives the command to run for Homebrew, WinGet and Linux packages, where running it is an opt-in. A CLI built on aclx has no installer of its own: npm or another package manager always owns its files.
- **A command that names the manager by the look of the path**, as [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/utils/installationInfo.ts) does for pnpm, Yarn, bun and Volta. It takes whatever matches nothing for a global install of npm. A wrong guess installs a second copy that shadows the first, or that nothing ever runs.
- **A notice about a new version with other commands.** [gh](https://github.com/cli/cli/blob/trunk/internal/ghcmd/cmd.go) has one, names `brew upgrade gh` only when it recognises Homebrew, and [shows it on a terminal only](https://github.com/cli/cli/blob/trunk/internal/update/update.go), which an agent does not have. In aclx it would need a cache and a background process, and `--context` has to work offline ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)).
- **Asking the registry over HTTP** without npm: core would have to read `.npmrc`, find the registry of a scope and its token, and could still disagree with the install that follows.

## Consequences

### The answer

- `commands` is a list to run in order, up to the first one that fails. It is not one line with `&&`, which Windows PowerShell 5.1 lacks ([PowerShell 7 introduced it](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_pipeline_chain_operators)), and a harness can ask about each command. `<bin> self skills install` is the second one when the CLI ships skills. _aclx choice_.
- The order of versions is the [precedence of SemVer](https://semver.org/#spec-item-11) (normative). `upToDate` is also `true` for a version newer than `latest`, such as a prerelease, so no command ever leads to an older one.
- Without a command although a newer version is out, `reason` says why. The output schema allows no other mix of `upToDate`, `commands` and `reason`.
- There is a command only for a global copy of npm: the package root is the package's own folder in what [`npm root -g`](https://docs.npmjs.com/cli/commands/npm-root) prints. A linked checkout, an alias, a project dependency, `npx` and every other manager get the `reason`. _aclx choice_.
- `--prefix` names the global folder, because the `npm` that the agent's shell finds may belong to another Node. It is the folder as npm names it, also when a link under it leads to the copy that runs. _aclx choice_. On Windows its path has slashes, and double quotes when it needs any, a form that cmd, PowerShell and Bash read alike. A path with `$` or a backtick is in single quotes, which cmd does not know.
- The answer does not look at a [`min-release-age`](https://docs.npmjs.com/cli/using-npm/config#min-release-age) in the person's `.npmrc`: npm then refuses the install with `ETARGET` until the version is old enough, and the agent leaves that setting alone, since it protects the person from a release that turns out to be harmful. _aclx choice_.

### Asking npm

- It is the npm beside the running Node, never the first one on the `PATH`, so `.npmrc`, a private registry, its token and a proxy work as in the install. Without one the failure is `USER_ACTION_REQUIRED`. _aclx choice_.
- A registry in the [`publishConfig`](https://docs.npmjs.com/cli/configuring-npm/package-json#publishconfig) of `package.json` is named in the question, in the install command and in the line of an Installed skill ([ADR 0011](0011-a-skill-is-rendered-once-for-every-harness-and-installed-as-an-owned-copy.md)). It is named [for the scope](https://docs.npmjs.com/cli/using-npm/scope#associating-a-scope-with-a-registry) when the package has one, so that what it depends on still comes from the person's own registry. npm has no such option for a name without a scope, so there the dependencies are asked of that registry too, and the install fails when it lacks them. `@scope:registry` in `publishConfig` comes before `registry`, as it does [when npm publishes](https://github.com/npm/npm-registry-fetch/blob/main/lib/index.js).
- npm's default registry is never named, also when `publishConfig` holds it: the option would override a mirror that the person configured in `.npmrc`. _aclx choice_.
- An address with a user, a query, or a character that a shell reads is not used, since the command is copied and shown. `checkCli` reports it before a release, for a CLI without skills too, because `self update-check` then fails for every user. No message shows the address, which may hold a password. _aclx choice_.
- npm is asked once, without its own repeats: with the defaults of npm 12.2.0 a registry that refuses the connection takes 84 seconds to be reported, and the caller can repeat a `read`. _aclx choice_.
- npm is asked with an empty cache folder of its own, which the Run removes. When a registry cannot be reached, npm [answers from its cache](https://github.com/npm/make-fetch-happen/blob/main/lib/cache/entry.js) and exits with 0, and none of its settings prevents that. An agent would then hear that an old version is the latest. _aclx choice_.
- `offline=true` in `.npmrc` stays in force. npm then finds nothing in the empty cache, and the failure is `USER_ACTION_REQUIRED` with its `ENOTCACHED`. _aclx choice_: whether npm may use the network is up to the person.
- npm does not look for a newer npm meanwhile. With an empty cache it would send that request every time, and nobody would see its notice. _aclx choice_.
- `npm root -g` prints `***` for a UUID in the path, so a folder is also recognised with its UUIDs hidden.

| What happened                                                                                  | Error code                                                                                                    |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| No connection, a timeout, or a registry that answers 429 or 5xx                                | `UNAVAILABLE`                                                                                                 |
| The registry does not know the package, or it has no `latest`                                  | `NOT_FOUND`. For an unknown package it says that a private one looks the same to someone who is not signed in |
| `"private": true`, or no name, version or registry that npm could be asked for                 | `NOT_FOUND` without asking, since the name may belong to someone else                                         |
| Any other failure of npm, such as 401, 403, a certificate, `offline=true` or a broken `.npmrc` | `USER_ACTION_REQUIRED`, in the words of npm                                                                   |

### The process

- npm runs through the Host ([ADR 0014](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md)), and it is the only program that core starts ([ADR 0015](0015-core-takes-one-runtime-dependency-and-writes-the-rest.md)).
- A Cancellation ends npm with SIGKILL ([ADR 0020](0020-a-run-is-stopped-through-one-signal-and-the-framework-names-the-cause.md)). npm ignored SIGTERM [while it waited for a download](https://github.com/duyquangnvx/agentcli/blob/main/packages/agentcli/src/setup/npm.ts), and here it only reads. _aclx choice_.
- The Run itself sends no request, so a proxy address that core cannot use does not stop it ([ADR 0024](0024-a-cli-uses-the-proxy-that-its-environment-names.md)). npm reads the proxy itself and reports what is wrong with it.
