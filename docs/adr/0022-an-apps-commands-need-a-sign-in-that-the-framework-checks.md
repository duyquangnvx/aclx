# An app's commands need a sign-in, which the framework checks and hands to the Dependencies factory

An app declares `auth` on `defineCli`, and from then on every command of the app needs a Sign-in. The framework checks it just before the Dependencies factory and gives the factory `token()`, a function that returns the access token. Before this, each app read a variable of its own, checked it and worded the failure, so an agent met `AUTH_REQUIRED` in a different form on every CLI, and `--context` could not say which variable to ask for. The one Sign-in there is comes from the environment variable `<BIN>_TOKEN` and holds for one Run.

## The rules, and what each rests on

- **`auth` is a key of its own beside `settings`, and needs it.** _aclx choice_: an app can have Settings and no account, but a token belongs to a service, and the Settings say which one that is. `auth: {}` is the whole declaration, because no option would have an effect yet.
- **`<BIN>_TOKEN` signs one Run in and is never stored.** _Common pattern_: [`gh`](https://cli.github.com/manual/gh_help_environment) and [`vercel`](https://vercel.com/docs/cli/global-options) take a token for one call in this way, which is what CI has. [clig.dev](https://clig.dev/#environment-variables) advises against secrets in variables; we keep this one because CI offers little else. An empty variable counts as unset, as for every variable of the framework ([ADR 0021](0021-an-app-declares-its-settings-and-a-profile-keeps-their-values.md)).
- **A token has the characters of an access token**, printable ASCII. _Normative_: [RFC 6749, appendix A.12](https://www.rfc-editor.org/rfc/rfc6749.html#appendix-A.12). The stricter form that [RFC 6750 §2.1](https://www.rfc-editor.org/rfc/rfc6750.html#section-2.1) gives a Bearer header is not enforced, since services issue tokens outside it. Anything else, such as a line break that came along from a file, would fail in the HTTP client as a bug of the app, so it is `AUTH_REQUIRED` and the message says why.
- **The check comes after Binding, the Confirmation and the Settings**, with `--dry-run` too, and also when the CLI has no factory or a test replaces it. _aclx choice_: a problem the agent can correct itself is reported before one that needs a person, and nothing of the app has run, so the failure is `not_started`.
- **`auth: false` on a command turns the check off and leaves `token()` in place.** _aclx choice_: a health check has to work without an account, and the one factory of the CLI ([ADR 0019](0019-dependencies-come-from-one-factory-typed-by-their-own-register-key.md)) has the same type for every command.
- **An error of `token()` that the app lets through ends the Run in its own Error code**, with the `outcome` that a throw has in that stage. _aclx choice_: the reason is known to the framework and is no bug of the app, so `INTERNAL` would hide it. One place decides it, where the framework settles any throw, so the factory, `plan`, `run`, a page of a Collection and a returned stream behave alike.
- **The error is found through `cause` and the `errors` of an `AggregateError`.** _Normative_: [ECMAScript](https://tc39.es/ecma262/#sec-installerrorcause) defines both, and HTTP clients wrap what a hook throws. An app that catches the error and returns its own `fail()`, or throws an error that does not hold it, has decided otherwise.

## Considered Options

- A `requireToken(env)` helper that the factory calls: no new declaration, but neither `--schema` nor `--context` could tell about it, and a command without an account would need a factory that guesses which command it is built for.
- `auth: true` on each command that needs an account: a forgotten one would run the app without a token. Forgetting `auth: false` fails at the first call.
- The token as a value in the factory's view: simpler while a token never changes in a Run, but it would have to be absent for `auth: false`, which gives every client two cases, and it could not be replaced later in a long Run.
- `token()` that returns a tagged union instead of rejecting: the client would have to carry a failure of the framework through every request function up to the handler.
- An exported error class to recognise the failure: no app has needed to tell it apart, since catching it is enough to replace it.
- Reporting `AUTH_REQUIRED` for any throw after `token()` rejected: it would cover a client that drops the cause, and also blame the sign-in for an unrelated bug that comes after a rejection the app handled.

## Consequences

- `--schema` lists `AUTH_REQUIRED` for every command of an app with `auth`, those with `auth: false` included, since `token()` can end them in it. `--context` lists `<BIN>_TOKEN` as required ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)). Discovery flags and commands under `self` never need a Sign-in.
- The framework treats the token like the value of a Secret field: `--debug` prints `***` in its place, and a suggested command that holds it is dropped. HTTP clients attach the request with its `Authorization` header to their errors.
- A `token()` that nobody awaits does not count as an Uncaught error ([ADR 0020](0020-a-run-is-stopped-through-one-signal-and-the-framework-names-the-cause.md)), so a client may ask for the token before it knows whether it needs it. A promise the app derives from it and drops still does.
- `outcome` is `unknown` when `run` of a `write` lets the error through, even if nothing was sent: the framework does not see the app's requests. An app that knows better catches it and returns `fail()`.
- The code that signs in is a module of its own, loaded only for a command of the app on a CLI with `auth`. A test on a built CLI checks the modules that a process loads.
- A 401 from the service is the app's to report, with `AUTH_REQUIRED` among the command's `errors`.
