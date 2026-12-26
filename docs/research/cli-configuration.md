# Configuration, profiles and secret input: cited facts

Research for the configuration direction of `@aclx/core`. State checked on 2026-12-26.

How to read this:

- **Fact** lines cite official docs, source code, a standard or a CVE record. Source links point at the default branch as read on 2026-12-26, so a later commit may move the lines.
- **Observed** means I ran the command here (Docker 29.1.2, npm 11.20.0, loopback addresses and fake tokens only). Every other behaviour is from docs or source and was not executed.
- **Inference** is my own conclusion.
- **Third party** is a researcher's or user's claim that the vendor's own docs do not state.

Standard or guidance status:

| Source                                                             | Status for a contract decision |
| ------------------------------------------------------------------ | ------------------------------ |
| XDG Base Directory 0.8, POSIX.1-2024, RFC 6750, RFC 8707, RFC 9700 | published specification        |
| CWE-15, CWE-200, CWE-214, CWE-522, CWE-526                         | published weakness taxonomy    |
| clig.dev, OWASP cheat sheets, Twelve-Factor                        | guidance                       |
| CLI documentation                                                  | common practice                |

## 1. Precedence

### What the standards say

- **clig.dev** ([Configuration](https://clig.dev/#configuration)): "Apply configuration parameters in order of precedence. Here is the precedence for config parameters, from highest to lowest: Flags; The running shell's environment variables; Project-level configuration (e.g. `.env`); User-level configuration; System wide configuration".
  - It sorts settings by how often they change. Varies per invocation: flags. Stable, but differs by project or user: flags "and probably environment variables too". "Stable within a project, for all users": "Use a command-specific, version-controlled file."
  - "Don't use `.env` as a substitute for a proper configuration file."
- **XDG Base Directory 0.8** ([spec](https://specifications.freedesktop.org/basedir/latest/)): user config in `$XDG_CONFIG_HOME` (default `$HOME/.config`), then `$XDG_CONFIG_DIRS` (default `/etc/xdg`). User beats system. Relative paths are invalid and ignored; a directory it creates gets mode 0700. State belongs in `$XDG_STATE_HOME`. It says nothing about flags, environment values or project files.
- **POSIX.1-2024** [XBD chapter 8](https://pubs.opengroup.org/onlinepubs/9799919799/basedefs/V1_chap08.html): "The name space of environment variable names containing lowercase letters is reserved for applications." [Chapter 12](https://pubs.opengroup.org/onlinepubs/9799919799/basedefs/V1_chap12.html) (utility syntax) contains no rule on configuration, precedence or secrets.

So the full order flag, env, project, user, default rests on **guidance**; only "user over system" is specified.

### What each CLI does

| CLI                 | Order, highest first                                                                                                    | Source                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| npm                 | flag, env, project `.npmrc`, user, global, builtin, default                                                             | [npm config](https://docs.npmjs.com/cli/v11/using-npm/config)                                       |
| git                 | `-c`, `GIT_CONFIG_*` env, worktree, local, global, system                                                               | [git-config](https://git-scm.com/docs/git-config)                                                   |
| aws                 | flag, env, files (no project file)                                                                                      | [authentication](https://docs.aws.amazon.com/cli/latest/userguide/cli-chap-authentication.html)     |
| aws endpoint        | `--endpoint-url`, `AWS_ENDPOINT_URL_<SERVICE>`, `AWS_ENDPOINT_URL`, `services` section, profile `endpoint_url`, default | [endpoints](https://docs.aws.amazon.com/sdkref/latest/guide/feature-ss-endpoints.html)              |
| gcloud              | flag, `CLOUDSDK_SECTION_PROPERTY` env, active configuration (no project file)                                           | [properties](https://docs.cloud.google.com/sdk/docs/properties)                                     |
| az                  | flag, env, config file                                                                                                  | [configuration](https://learn.microsoft.com/en-us/cli/azure/azure-cli-configuration)                |
| kubectl             | `--context`, then `current-context`; the file is `--kubeconfig`, `KUBECONFIG`, `~/.kube/config`                         | [kubeconfig](https://kubernetes.io/docs/concepts/configuration/organize-cluster-access-kubeconfig/) |
| docker              | `--context` or `--host`, `DOCKER_HOST`, `DOCKER_CONTEXT`, `currentContext`, default                                     | [cli.go](https://github.com/docker/cli/blob/master/cli/command/cli.go) `resolveContextName`         |
| gh                  | env token, stored account; no project config                                                                            | [environment](https://cli.github.com/manual/gh_help_environment)                                    |
| vercel              | `--project`, `VERCEL_PROJECT_ID`, `.vercel/project.json`                                                                | [global options](https://vercel.com/docs/cli/global-options)                                        |
| cargo               | `--config`, env, `.cargo/config.toml` from the working directory upward, `$CARGO_HOME`                                  | [config](https://doc.rust-lang.org/cargo/reference/config.html)                                     |
| terraform variables | `-var`, `*.auto.tfvars`, `terraform.tfvars`, **env**, default                                                           | [variables](https://developer.hashicorp.com/terraform/language/values/variables)                    |

### Where they disagree

1. **Terraform variables put project files above the environment**, the opposite of clig.dev and npm.
2. **A credential in the environment often breaks the order.**
   - stripe: `STRIPE_API_KEY` beats the `--api-key` flag. "Setting environment variables will override all other credentials and configuration settings" ([docs](https://docs.stripe.com/cli/api_keys)).
   - wrangler: `CLOUDFLARE_API_TOKEN` "overrides all profiles", including the `--profile` flag ([profiles](https://developers.cloudflare.com/workers/wrangler/profiles/)).
3. **Two tools of one vendor differ.** In wrangler `account_id` in the project file beats `CLOUDFLARE_ACCOUNT_ID`; the vendor's `cf` CLI and Vite plugins prefer the env ([workers-sdk#17205](https://github.com/cloudflare/workers-sdk/pull/17205), merged).
4. **Docker's documentation contradicts its behaviour.** The [reference](https://github.com/docker/cli/blob/master/docs/reference/commandline/docker.md) says `DOCKER_CONTEXT` "overrides `DOCKER_HOST` env var". Observed: with both set, `docker context show` prints `default`, so `DOCKER_HOST` wins.

**Inference:** a chain of silent overrides is hard even for its authors to state correctly. This supports extending ADR 0006 in `docs/adr/` ("input sources never override each other") to settings that choose the target or the credential, and keeping plain precedence only for harmless preferences.

### Which ones show where a value came from

| CLI        | How                                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| git        | `git config --show-origin --show-scope` ([docs](https://git-scm.com/docs/git-config))                                                                                                 |
| aws        | `aws configure list`: columns NAME, VALUE, TYPE, LOCATION, secrets masked ([docs](https://docs.aws.amazon.com/cli/latest/reference/configure/list.html))                              |
| npm        | `npm config list` groups by file and marks a losing value. Observed: `; registry = "http://127.0.0.1:9/" ; overridden by project`                                                     |
| databricks | `databricks auth describe`: "host: ... (from ~/.databrickscfg config file)", "profile: ... (from --profile flag)" ([docs](https://docs.databricks.com/aws/en/dev-tools/cli/profiles)) |

**A display built separately from the resolver goes wrong.** [aws-cli#9856](https://github.com/aws/aws-cli/issues/9856) (open): `configure list` shows the wrong effective `region` and source, because the credentials file wins at run time and the display reads the config file. The report should come from the resolver's own result.

## 2. Profiles, contexts and accounts

### What one name holds

| CLI        | Unit                                                               | Holds server or endpoint                  | Holds credential                                       | Shape                                        |
| ---------- | ------------------------------------------------------------------ | ----------------------------------------- | ------------------------------------------------------ | -------------------------------------------- |
| aws        | profile                                                            | yes (`endpoint_url`, region)              | yes                                                    | one bundle                                   |
| databricks | profile                                                            | yes (`host`)                              | yes                                                    | one bundle                                   |
| gcloud     | configuration                                                      | yes (endpoint overrides, project, region) | names an account; the credential is stored per account | bundle with a reference                      |
| kubectl    | context                                                            | names a cluster                           | names a user                                           | join of two separate axes                    |
| docker     | context                                                            | yes, plus TLS                             | registry logins are separate, keyed by registry        | separate axes                                |
| gh         | host, then account                                                 | host is the outer key                     | per host and account                                   | separate axes, credential under its server   |
| wrangler   | profile (beta)                                                     | no                                        | yes, one OAuth login scoped to chosen accounts         | credential, plus `account_id` in the project |
| supabase   | `--profile` is the API environment                                 | yes                                       | token stored separately; project linked per directory  | three separate axes                          |
| stripe     | project name, plus an active context (account and live or sandbox) | no                                        | yes                                                    | bundle                                       |
| vercel     | login, team (`--scope`), linked project                            | no                                        | login only                                             | separate axes                                |
| az         | subscription under a login                                         | cloud is separate                         | login is separate                                      | separate axes                                |

Sources: [aws files](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-files.html), [gcloud configurations](https://docs.cloud.google.com/sdk/docs/configurations), [kubeconfig](https://kubernetes.io/docs/concepts/configuration/organize-cluster-access-kubeconfig/), [docker contexts](https://docs.docker.com/engine/manage-resources/contexts/), [gh multiple accounts](https://github.com/cli/cli/blob/trunk/docs/multiple-accounts.md), [wrangler profiles](https://developers.cloudflare.com/workers/wrangler/profiles/), [supabase CLI](https://supabase.com/docs/reference/cli/introduction), [az subscriptions](https://learn.microsoft.com/en-us/cli/azure/manage-azure-subscriptions-azure-cli).

**No agreement exists.** What does recur: wherever one CLI talks to more than one server, the credential is stored under, or joined by name to, its server.

### How one is chosen

| CLI        | Per call                                    | Per session                                                                                                                                              | Per directory                | Permanent, mutable                |
| ---------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | --------------------------------- |
| aws        | `--profile`                                 | `AWS_PROFILE`                                                                                                                                            | none                         | none; the profile named `default` |
| gcloud     | `--configuration`, `--account`, `--project` | `CLOUDSDK_ACTIVE_CONFIG_NAME`                                                                                                                            | docs suggest direnv          | `config configurations activate`  |
| kubectl    | `--context`                                 | only via `KUBECONFIG`                                                                                                                                    | none                         | `config use-context`              |
| docker     | `--context`                                 | `DOCKER_CONTEXT`                                                                                                                                         | none                         | `context use`                     |
| az         | `--subscription`                            | only via `AZURE_CONFIG_DIR`                                                                                                                              | none                         | `account set`                     |
| gh         | none yet                                    | `GH_TOKEN` only                                                                                                                                          | none yet                     | `auth switch`                     |
| wrangler   | `--profile`                                 | `CLOUDFLARE_AUTH_PROFILE` (in [source](https://github.com/cloudflare/workers-sdk/blob/main/packages/workers-auth/src/env-vars.ts), not in the docs page) | `auth activate <name> [dir]` | none; `default`                   |
| databricks | `--profile`                                 | `DATABRICKS_CONFIG_PROFILE`                                                                                                                              | bundle file                  | `auth switch`                     |
| stripe     | `--project-name`                            | none found                                                                                                                                               | none                         | `stripe switch`                   |

aws and wrangler have **no mutable "current" pointer**. A proposed global switch for wrangler ([workers-sdk#17143](https://github.com/cloudflare/workers-sdk/pull/17143)) was closed unmerged; wrangler keeps directory bindings in user-side storage keyed by absolute path, not in the repository ([profiles.ts](https://github.com/cloudflare/workers-sdk/blob/main/packages/workers-auth/src/profiles.ts)).

### Trouble caused by a mutable "current"

- **gh, stated by a maintainer:** "Because `gh auth switch` changes global active-account state, parallel terminals, scripts, and `gh`-backed Git operations can interfere with each other" ([cli#15245](https://github.com/cli/cli/issues/15245), open, 2026-12-05, author association MEMBER). It proposes a per-command `--account` and `GH_ACCOUNT`, directory and owner bindings, and `--explain`.
- **gh with agents:** [cli#13768](https://github.com/cli/cli/issues/13768) (open): "`gh` account selection is global which makes it difficult to work concurrently with agents". [cli#12145](https://github.com/cli/cli/issues/12145): "accidental operations under the wrong account".
- **az, official docs:** concurrent commands can hit write conflicts on the shared token cache; the advice is a separate `AZURE_CONFIG_DIR` per script ([tips](https://learn.microsoft.com/en-us/cli/azure/use-azure-cli-successfully-tips#concurrent-execution)). Open since 2019: [azure-cli#9427](https://github.com/Azure/azure-cli/issues/9427), corruption of `~/.azure`. Also [azure-cli#17989](https://github.com/Azure/azure-cli/issues/17989): "a little unsafe".
- **balena post-mortem, 2023-09-11** ([incident](https://status.balena.io/incidents/7r5xll41mrdq)): an operator set `KUBECTL_CONTEXT` for the test cluster. The tool "did not respect the environment variable and instead used the default Kubernetes context set in ~/.kube/config, which was pointing at the live production cluster", and it deleted the production assets. The failure has two parts: a silent fallback to a mutable default, and an unrecognised variable that nothing reported.
- **kubectl refused the variable** ([kubernetes#27308](https://github.com/kubernetes/kubernetes/issues/27308), +240, closed): maintainers objected that a script which passes `--kubeconfig` would then "pick up namespace or context changes from the environment". This is a real argument against ambient selectors, and the opposite risk to balena's.

I found **no primary post-mortem of parallel agents sharing a current context**; the gh issues are the closest evidence.

## 3. A named profile and an environment token together

| CLI            | Named by                    | Env credential also set    | Result                                        | Signal                                                                             |
| -------------- | --------------------------- | -------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------- |
| aws            | `AWS_PROFILE`               | access key pair            | **env keys win**                              | silent                                                                             |
| aws            | `--profile`                 | access key pair            | **profile wins**                              | silent, `--debug` only                                                             |
| databricks CLI | `--profile`                 | complete, conflicting auth | profile wins, or **error** on a real conflict | error                                                                              |
| databricks CLI | `DATABRICKS_CONFIG_PROFILE` | auth env                   | env wins                                      | silent                                                                             |
| wrangler       | `--profile`                 | `CLOUDFLARE_API_TOKEN`     | env wins                                      | documented, no error found                                                         |
| stripe         | `--api-key`                 | `STRIPE_API_KEY`           | env wins                                      | silent                                                                             |
| gh             | `auth switch`               | `GH_TOKEN`                 | **error**                                     | error                                                                              |
| docker         | `--host` and `--context`    | n/a                        | **error**                                     | "conflicting options: cannot specify both --host and --context" (observed, exit 1) |
| docker         | `--context`                 | `DOCKER_HOST`              | flag wins                                     | silent (observed)                                                                  |

**The exact aws rule** ([config-vars](https://docs.aws.amazon.com/cli/latest/topic/config-vars.html)): "If AWS_PROFILE environment variable is set and the AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY environment variables are set, then the credentials provided by AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY will override the credentials located in the profile provided by AWS_PROFILE." The flag case is in [credentials.py](https://github.com/aws/aws-cli/blob/v2/awscli/botocore/credentials.py): "An explicitly provided profile will negate an EnvProvider."

Vendors who met the trap moved toward errors:

- **databricks:** [cli#5096](https://github.com/databricks/cli/issues/5096), "`--profile` is ignored when env variables are present"; direnv had set the variables and results came from the wrong workspace. The fix in [loader.go](https://github.com/databricks/cli/blob/main/libs/databrickscfg/loader.go): "Unlike the SDK's default env-first chain, the profile wins over auth env vars (#5096)", and "a complete conflicting env auth method surfaces as an error rather than being silently dropped".
- **aws:** [aws-cli#9869](https://github.com/aws/aws-cli/issues/9869): `aws login` reported success while older static keys kept winning. A maintainer: from 2.32.32 `aws login` "will now print an error and fail" for a profile already configured with another kind of credential.
- **gh:** `auth switch` fails with "The value of the %s environment variable is being used for authentication..." ([switch.go](https://github.com/cli/cli/blob/trunk/pkg/cmd/auth/switch/switch.go)).

**Inference:** a named profile plus an env credential should fail before anything starts, naming both sources. That matches ADR 0006 and has precedent in databricks, docker and gh.

## 4. Naming and reporting the target

### Requiring or checking the target on a write

- **stripe:** the default is test mode; `--live` is needed per call. A mismatch with the active context is an error: "You're in live mode. Add --live to run the command, or run `stripe switch` to select a sandbox." ([base.go](https://github.com/stripe/stripe-cli/blob/master/pkg/requests/base.go)).
- **stripe, written for agents:** `stripe pay` with JSON output returns the available accounts and requires a rerun with `--financial-account`; the text says "Ask the user to choose the source account instead of guessing".
- **supabase** ([db push](https://supabase.com/docs/reference/cli/supabase-db-push)): pushes to the **local** database unless `--remote` is given. An earlier request, [cli#3910](https://github.com/supabase/cli/issues/3910): "Otherwise I risk accidentally torching the wrong database."
- **heroku:** with several candidate apps it refuses to guess: "we can't determine which app you want to run this command against. Specify the app you want with --app or --remote" ([app.ts](https://github.com/heroku/heroku-cli-command/blob/main/src/flags/app.ts)).
- **vercel:** `--yes` "does not choose a team"; several teams also need `--scope`. Setting only one of `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` is an error ([link](https://vercel.com/docs/cli/link)).
- **tilt:** refuses a cluster that is not known to be local unless the project lists it in `allow_k8s_contexts` ([docs](https://docs.tilt.dev/choosing_clusters.html)).
- **wrangler:** warns only: "Multiple environments are defined in the Wrangler configuration file, but no target environment was specified" ([source](https://github.com/cloudflare/workers-sdk/blob/main/packages/wrangler/src/core/register-yargs-command.ts)).

### Asserting the expected account

The project states which account it expects, and a mismatch fails:

- wrangler `account_id` in the project file "acts as a failsafe". "If a command targets an account that the active profile cannot reach, Wrangler fails with an error that names the account and profile. Wrangler does not fall back to another account."
- terraform AWS provider `allowed_account_ids`: "to prevent you from mistakenly using an incorrect one (and potentially end up destroying a live environment)" ([docs](https://registry.terraform.io/providers/hashicorp/aws/latest/docs)).
- S3 `--expected-bucket-owner`: the caller names the owner and the server checks it ([docs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucket-owner-condition.html)).
- databricks bundles: the profile's host must equal the bundle's host ([workspace.go](https://github.com/databricks/cli/blob/main/bundle/config/workspace.go)).

**Inference:** this is the safe job for a project file. It may _narrow_ where a credential goes, and never _widen_ or redirect it.

### Reporting which target was used

- supabase: "The command prints a Target: line on stderr naming the database it resolved."
- stripe: "▸ Running in <name> · live|sandbox (<acct>)" on stderr ([profile.go](https://github.com/stripe/stripe-cli/blob/master/pkg/config/profile.go)).
- wrangler: prints the active profile with its banner, and lists `targets` in its [ND-JSON output file](https://developers.cloudflare.com/workers/wrangler/system-environment-variables/).
- aws, kubectl, gh and gcloud report it only through a separate command, such as `aws sts get-caller-identity`, `kubectl config current-context` or `gh auth status`.

I found no CLI that puts the resolved profile, account and server into the structured result of **every** command.

## 5. Project-level configuration and its security

### Where it sits

| File                              | Committed                                                                                                                                                  | Written by                 | Holds                            |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | -------------------------------- |
| `wrangler.toml`, `wrangler.jsonc` | yes                                                                                                                                                        | hand                       | `account_id`, environments       |
| `supabase/config.toml`            | yes                                                                                                                                                        | `supabase init`, then hand | settings; secrets as `env(NAME)` |
| project `.npmrc`                  | often                                                                                                                                                      | hand                       | `registry`                       |
| `.vercel/project.json`            | **no**; linking adds `.vercel` to `.gitignore` ([source](https://github.com/vercel/vercel/blob/main/internals/cli-core/src/util/link/add-to-gitignore.ts)) | `vercel link`              | `orgId`, `projectId`             |
| `.git/config`                     | not part of a clone                                                                                                                                        | `git config`               | everything                       |
| aws, gcloud, gh, kubectl          | none                                                                                                                                                       |                            |                                  |

### Vulnerabilities: a repository redirected something

| Record                                                                                                    | What the repository did                                                                                                                              | Fix                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [CVE-2026-21852](https://www.cve.org/CVERecord?id=CVE-2026-21852), Claude Code before 2.0.65 (CWE-522)    | project settings set `ANTHROPIC_BASE_URL`; requests carrying the API key left before the trust prompt                                                | no API request before the trust dialog is confirmed ([Check Point](https://research.checkpoint.com/2026/rce-and-api-token-exfiltration-through-claude-code-project-files-cve-2025-59536/)) |
| [CVE-2025-61260](https://www.cve.org/CVERecord?id=CVE-2025-61260), Codex CLI up to 0.23.0                 | project `.env` moved `CODEX_HOME` into the repository                                                                                                | `.env` can no longer redirect `CODEX_HOME` into a project ([Check Point](https://research.checkpoint.com/2025/openai-codex-cli-command-injection-vulnerability/))                          |
| [CVE-2026-12537](https://www.cve.org/CVERecord?id=CVE-2026-12537), Gemini CLI before 0.39.1               | headless mode trusted the workspace automatically and loaded its `.env` and settings                                                                 | headless in an untrusted folder now fails with `FatalUntrustedWorkspaceError` ([docs](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/trusted-folders.md))                  |
| [CVE-2026-50017](https://www.cve.org/CVERecord?id=CVE-2026-50017), pnpm before 10.34.0 and 11.4.0         | project `.npmrc` set only `registry=`; the user's unscoped token went there                                                                          | credentials from user config are not rebound to a registry the repository chose                                                                                                            |
| [CVE-2026-55180](https://www.cve.org/CVERecord?id=CVE-2026-55180), pnpm before 10.34.2 and 11.5.3         | `${ENV_VAR}` in project `.npmrc` expanded into a registry URL                                                                                        | placeholders are not expanded in project files                                                                                                                                             |
| [GHSA-vx52-2968-3vc6](https://github.com/advisories/GHSA-vx52-2968-3vc6), pnpm before 10.34.5 and 11.11.0 | the same through proxy settings, which the first fix's list had left out                                                                             | list extended                                                                                                                                                                              |
| [CVE-2024-53858](https://www.cve.org/CVERecord?id=CVE-2024-53858), gh up to 2.62.0                        | submodules on other hosts received the token                                                                                                         | the hosts that receive a token are limited                                                                                                                                                 |
| [CVE-2016-3956](https://www.cve.org/CVERecord?id=CVE-2016-3956), npm                                      | the token went with every request, "regardless of the destination" ([Node.js](https://nodejs.org/en/blog/vulnerability/npm-tokens-leak-march-2016/)) | the token goes only to its registry                                                                                                                                                        |
| [CVE-2026-81101](https://www.cve.org/CVERecord?id=CVE-2026-81101), airtable-mcp-cli before 0.2.5          | not a repository: `configure` accepted any endpoint and stored it beside the token                                                                   | vendor hosts over HTTPS only                                                                                                                                                               |

### How vendors limit project files

- **A trust prompt does not protect a non-interactive caller.** Claude Code's own docs: `claude -p` "never shows the trust dialog", and there the project's `env` block is "Used" even in a folder never trusted ([permissions](https://code.claude.com/docs/en/permissions#what-runs-before-you-trust-a-folder)). Its list of variables a project cannot set covers config directories, telemetry exporters and sign-in tokens ([settings reference](https://code.claude.com/docs/en/settings-reference#env)); that passage does not name `ANTHROPIC_BASE_URL`, though it says "They include", so the list may be partial. Third party: [Backslash](https://www.backslash.security/blog/your-claude-code-token-might-end-somewhere-you-dont-expect) reports the base URL still applies in scripted mode on 2.1.220.
- **Codex removes the dangerous keys** ([advanced config](https://learn.chatgpt.com/docs/config-file/config-advanced)): "Project config files can't override settings that redirect credentials, alter host-owned app request metadata, change provider auth, select config profiles, or run machine-local notification/telemetry commands." Ignored with a warning: `openai_base_url`, `chatgpt_base_url`, `apps_mcp_product_sku`, `model_provider`, `model_providers`, `notify`, `profile`, `profiles`, `experimental_realtime_ws_base_url`, `otel`.
- **git calls this protected configuration:** "certain options are only respected when they are specified in protected configuration, and ignored otherwise", meaning system, global and command scope ([git-config](https://git-scm.com/docs/git-config)).
- **pnpm fails rather than ignores** where ignoring would change the target: a registry URL with a placeholder "fails the command instead, because ignoring it would resolve packages from another registry" ([docs](https://pnpm.io/npmrc)).
- **direnv** runs nothing until `direnv allow` is given for that exact file ([man page](https://direnv.net/man/direnv.1.html)).

**Inference:** aclx can mark each declared setting as allowed or not allowed in a project file, with "not allowed" as the default. An allow-list avoids the pnpm proxy miss. Endpoint, profile and credential stay out of it.

### Binding a token to its server

- **npm** ([npmrc](https://docs.npmjs.com/cli/v11/configuring-npm/npmrc)): "The settings `_auth`, `_authToken`, `username`, `_password`, `certfile`, and `keyfile` must all be scoped to a specific registry. This ensures that npm will never send credentials to the wrong host." The key is `//registry.npmjs.org/:_authToken`. An unscoped token fails with `ERR_INVALID_AUTH` (observed).
- **A repair command can undo the binding (observed, npm 11.20.0).** User `.npmrc`: an unscoped `_authToken` and `registry=http://127.0.0.1:9/`. Project `.npmrc`: `registry=http://127.0.0.1:8/`. The error recommended `npm config fix`, and that command rewrote the _user's_ file to `//127.0.0.1:8/:_authToken`, which is the registry the project chose. Inference: a later request to that registry would carry the token. A binding must never be derived from merged configuration.
- **terraform** puts the host in the name: `TF_TOKEN_app_terraform_io`, or a `credentials "host"` block ([config file](https://developer.hashicorp.com/terraform/cli/config/config-file)).
- **gh** uses `GH_TOKEN` for github.com and ghe.com only, and `GH_ENTERPRISE_TOKEN` elsewhere ([environment](https://cli.github.com/manual/gh_help_environment)).
- **cargo** uses `CARGO_REGISTRIES_<NAME>_TOKEN` ([docs](https://doc.rust-lang.org/cargo/reference/registry-authentication.html)).
- **Standards:** [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700) says access tokens "SHOULD be audience-restricted to a specific resource server or, if that is not feasible, to a small set of resource servers"; [RFC 6750](https://www.rfc-editor.org/rfc/rfc6750) lists "token redirect" as a threat; [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707) defines the resource indicator. They bind the issuer and the token. Applying the same rule to a client's storage is an inference.

## 6. Secrets as input

### What the guidance and standards say

- **clig.dev on flags** ([Arguments and flags](https://clig.dev/#arguments-and-flags)): "**Do not read secrets directly from flags.** When a command accepts a secret, e.g. via a `--password` flag, the flag value will leak the secret into `ps` output and potentially shell history. And, this sort of flag encourages the use of insecure environment variables for secrets." "Consider accepting sensitive data only via files, e.g. with a `--password-file` flag, or via `stdin`."
- **clig.dev on environment variables** ([Environment variables](https://clig.dev/#environment-variables)): "**Do not read secrets from environment variables.** While environment variables may be convenient for storing secrets, they have proven too prone to leakage". "Secrets should only be accepted via credential files, pipes, `AF_UNIX` sockets, secret management services, or another IPC mechanism."
- **[CWE-214](https://cwe.mitre.org/data/definitions/214.html):** "A process is invoked with sensitive command-line arguments, environment variables, or other elements that can be seen by other processes on the operating system." This is the strongest published basis for keeping secrets out of argv.
- **[CWE-526](https://cwe.mitre.org/data/definitions/526.html):** "The product uses an environment variable to store unencrypted sensitive information".
- **POSIX has no rule on secrets**, but [`ps`](https://pubs.opengroup.org/onlinepubs/9799919799/utilities/ps.html) prints `args`, and "Applications cannot depend on being able to modify their argument list and having that modification be reflected in the output of ps." So hiding an argument after start is not dependable.
- **[OWASP Secrets Management](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html):** "Avoid passing secrets through environment variables where feasible". I found no OWASP or ASVS 5.0 text about argv.

**The conflict:** [Twelve-Factor](https://12factor.net/config) stores credentials in the environment, and nearly every surveyed CLI accepts an env token for CI (kubectl's docs list none). On Linux the two also differ in exposure: by default (`hidepid=0`) "Everybody may access all /proc/pid directories", and `hidepid=1` is needed to protect `/proc/<pid>/cmdline` ([proc(5)](https://man7.org/linux/man-pages/man5/proc.5.html)); `/proc/<pid>/environ` is "governed by a ptrace access mode" check in every case ([environ](https://man7.org/linux/man-pages/man5/proc_pid_environ.5.html)).

### What CLIs do

| CLI                         | Safe path                      | Value in argv                                                                              |
| --------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------ |
| docker login                | `--password-stdin`             | allowed, warns "Using --password via the CLI is insecure"                                  |
| docker secret create        | file or `-` only               | **impossible**                                                                             |
| gcloud secrets versions add | `--data-file=PATH` or `-` only | **impossible**                                                                             |
| gh auth login               | `--with-token`, stdin only     | **impossible**                                                                             |
| gh secret set               | stdin, or `-f` file            | allowed, `--body`                                                                          |
| cargo login                 | stdin                          | deprecated: "`cargo login <token>` is deprecated in favor of reading `<token>` from stdin" |
| wrangler secret put         | prompt or stdin                | no value argument documented                                                               |
| kubectl create secret       | `--from-file`                  | allowed, `--from-literal`                                                                  |
| vault                       | `-` for stdin, `@file`         | allowed; docs: "may be captured by shell history or process listings"                      |
| aws                         | `file://` on any parameter     | allowed; docs advise a file for secrets                                                    |
| op item create              | JSON template                  | allowed; "Command arguments can be visible to other processes on your machine"             |
| supabase login              | prompt, env                    | allowed, `--token`                                                                         |

Sources: [docker login](https://docs.docker.com/reference/cli/docker/login/), [docker secret create](https://docs.docker.com/reference/cli/docker/secret/create/), [gcloud](https://docs.cloud.google.com/sdk/gcloud/reference/secrets/versions/add), [gh auth login](https://cli.github.com/manual/gh_auth_login), [gh secret set](https://cli.github.com/manual/gh_secret_set), [cargo source](https://github.com/rust-lang/cargo/blob/master/src/bin/cargo/commands/login.rs), [wrangler](https://developers.cloudflare.com/workers/wrangler/commands/workers/), [kubectl](https://kubernetes.io/docs/tasks/configmap-secret/managing-secret-using-kubectl/), [vault login](https://developer.hashicorp.com/vault/docs/commands/login), [aws exposure risks](https://docs.aws.amazon.com/secretsmanager/latest/userguide/security_cli-exposure-risks.html), [op](https://developer.1password.com/docs/cli/item-create/).

**Shared:** a file path, with `-` for stdin. That is already the form ADR 0006 defines for `cli.file`.

**Agent-specific.** Third party: [claude-code#95680](https://github.com/anthropics/claude-code/issues/95680) (user report): "A secret reaches the transcript whenever Claude composes a command that embeds one". Inference: for an agent, stdin fed by a heredoc or `echo` leaks into the transcript just as argv does. Only a file path, the _name_ of a variable, or a pipe from a secret manager keeps the value out, so error text and docs should recommend those.

**Never print part of a secret.** [CVE-2026-64652](https://www.cve.org/CVERecord?id=CVE-2026-64652): the masking in `gh auth status` leaked part of the token.

### Can a framework declare "not on the command line"?

| Framework    | Closest feature                                                                                                                                                                               | Rejects a literal value                                                                                                                                                        |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| oclif        | flag `allowStdin: 'only'`                                                                                                                                                                     | **yes**: "Flag --${name} can only be read from stdin. The value must be "-" or not provided at all." ([parse.ts](https://github.com/oclif/core/blob/main/src/parser/parse.ts)) |
| clap         | `hide_env_values`                                                                                                                                                                             | no, hides the value from help only ([docs](https://docs.rs/clap/latest/clap/struct.Arg.html))                                                                                  |
| click        | `hide_input`                                                                                                                                                                                  | no, affects prompts only ([docs](https://click.palletsprojects.com/en/stable/prompts/))                                                                                        |
| cobra, pflag | `Hidden`                                                                                                                                                                                      | no, hides the flag from help ([source](https://github.com/spf13/pflag/blob/master/flag.go))                                                                                    |
| yargs        | hide options                                                                                                                                                                                  | no ([api](https://github.com/yargs/yargs/blob/main/docs/api.md))                                                                                                               |
| PowerShell   | `SecureString` parameter, with lint rule [AvoidUsingPlainTextForPassword](https://learn.microsoft.com/en-us/powershell/utility-modules/psscriptanalyzer/rules/avoidusingplaintextforpassword) | by type                                                                                                                                                                        |

oclif restricts the _channel_. It does not know the field is a secret, so it does not redact it. I found no framework where one "secret" declaration drives argv rejection, redaction and discovery together. **aclx choice:** that combination would be aclx's own.

## 7. How configuration is edited, and formats

| CLI        | User file                             | Format        | Edited by                                                                          |
| ---------- | ------------------------------------- | ------------- | ---------------------------------------------------------------------------------- |
| git        | `~/.gitconfig`                        | own, INI-like | `git config list, get, set, unset, edit`                                           |
| npm        | `~/.npmrc`                            | ini           | `npm config set, get, list, delete, edit, fix`; refuses `get` for protected values |
| aws        | `~/.aws/config`, `~/.aws/credentials` | INI           | `aws configure set, get, list, list-profiles, import`                              |
| az         | `~/.azure/config`                     | INI           | `az config set, get, unset`                                                        |
| gcloud     | per-configuration files               | not verified  | `gcloud config set, unset, get, list`                                              |
| gh         | `config.yml`, `hosts.yml`             | YAML          | `gh config set, get, list`; `auth` for hosts                                       |
| kubectl    | `~/.kube/config`                      | YAML          | `kubectl config set-context, use-context, unset, view`                             |
| docker     | `~/.docker/config.json`               | JSON          | by hand; `context` and `login`                                                     |
| stripe     | `~/.config/stripe/config.toml`        | TOML          | `stripe config --set, --unset, --list, -e`                                         |
| databricks | `~/.databrickscfg`                    | INI           | `auth login`, or by hand                                                           |
| vercel     | `config.json`, `auth.json`            | JSON          | generated; "shouldn't need to be altered"                                          |
| terraform  | `.terraformrc`                        | HCL           | by hand; `login` writes a separate `credentials.tfrc.json`                         |

- **Shared:** user-level files get `config set, get, list, unset`. Project files are written by hand or by an init or link command.
- **Not shared:** the format. INI, YAML, TOML, JSON and HCL all appear, so a format choice needs its own argument.
- **Credential file apart from settings file:** aws, gh, vercel and terraform do this; databricks, npm and kubectl keep both in one file. In aws-cli#9869 the split itself caused trouble, because both files could define a credential for one profile.

## Design consequences (all inference)

1. Precedence flag, env, project, user, default is defensible as **guidance** for preferences. For server, profile and credential, two sources that disagree should fail with both names.
2. No mutable global "current". Use a per-call argument and a per-process variable; if a directory binding is wanted, keep it on the user's side.
3. Store the credential under its server. Changing a server must not carry the old credential along, at user level either (CVE-2026-81101).
4. A project file may assert or narrow the target; allow-list its fields. No trust prompt, since it cannot protect a non-interactive caller.
5. Put the resolved profile, account, server and the source of each in the result, taken from the resolver itself.
6. A secret field takes a path or `-`, never a literal, and its value never appears in output, not even masked.
7. Report a set but unrecognised `<BIN>_*` variable; balena shows the cost of silence.

## Not verified

- Any primary post-mortem of parallel agents sharing a current context.
- Whether gcloud shows the source of a value or prints its active configuration on ordinary commands; its file format.
- `aws configure list` with `--profile` and env keys both set. From [list.py](https://github.com/aws/aws-cli/blob/v2/awscli/customizations/configure/list.py) it may display the env keys although the profile is used; not run.
- Whether `CLOUDFLARE_AUTH_PROFILE` is in a released wrangler; it is on `main` and missing from the profiles page.
- Whether wrangler reading `CLOUDFLARE_API_BASE_URL` from a repository's `.env` can redirect a token. The docs list the variable and `.env` loading; I found no advisory and did not test it.
- Whether Claude Code currently blocks `ANTHROPIC_BASE_URL` from project settings in `-p` mode, beyond the docs and the third-party report above.
- Salesforce documentation (403); only its source was read.
- Apart from the Docker and npm runs marked "observed", no behaviour was executed.
