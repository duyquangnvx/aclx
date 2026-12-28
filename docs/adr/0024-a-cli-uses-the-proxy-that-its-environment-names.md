# A CLI uses the proxy that its environment names

`run(cli)` sends the requests of the process through the proxy in `HTTP_PROXY` and `HTTPS_PROXY`, except those to a host in `NO_PROXY` or to a loopback address. It does so with Node's [`http.setGlobalProxyFromEnv()`](https://nodejs.org/download/release/v24.16.0/docs/api/http.html#httpsetglobalproxyfromenvproxyenv), which every Node we support has, before the Run loads anything of the app. An agent often works in a sandbox whose only way out is a proxy, and Node ignores these variables unless `NODE_USE_ENV_PROXY` is set. In two authoring trials the client that an agent wrote went around the proxy and reached nothing ([#1144](https://github.com/duyquangnvx/issues/issues/1144), [#1145](https://github.com/duyquangnvx/issues/issues/1145)). Core's own sign-in did too.

## Considered Options

- Leaving it to the app or to `NODE_USE_ENV_PROXY=1`: a CLI cannot set that variable for its own process, and every app would have to find out by itself.
- A proxy only for the HTTP client of the framework: the sign-in and an app that uses `fetch` or an SDK would still go around it.
- A proxy agent of our own, or a package: core would hold the rules of tunnels and `NO_PROXY` that Node already has.
- Failing only when a request is sent: Node offers no place to do that for every client. The Run would also end with whatever the app makes of a failed request.

## Consequences

### Which proxy

- The variables are read in their lower-case form first, and an empty one counts as not set. _Common pattern_: `curl`, `git` and `npm` read these variables, and Node itself [lets the lower-case form win](https://nodejs.org/download/release/v24.16.0/docs/api/http.html#built-in-proxy-support). `ALL_PROXY` is not read, since Node does not.
- **A loopback address never goes through the proxy**: `localhost` and the names under it, `127.0.0.0/8` and `::1`. _Common pattern_: [Go](https://pkg.go.dev/golang.org/x/net/http/httpproxy#Config.ProxyFunc) does the same. Node does not: without this rule `fetch` and `http` send a request for `127.0.0.1` to the proxy, whose loopback is another machine's. The browser sign-in asks its own port there. The rule holds under `NODE_USE_ENV_PROXY=1` too, because the framework replaces what Node has set up.
- In `127.0.0.0/8`, `fetch` spares only `127.0.0.1`: it takes no range in `NO_PROXY`, unlike `http`.
- `NO_PROXY` may separate its hosts with commas or spaces, and a `*` among them means every host. _aclx choice_: `fetch` and `http` in Node each take only a part of that, so the framework gives both one form that they read alike. One difference is left: `example.com` also spares its subdomains for `fetch`, while `http` needs `.example.com`.
- With `HTTP_PROXY` alone, `fetch` sends `https:` requests through it as well, and `http` does not. That is Node's behaviour, and nothing in its interface changes it.
- It reaches `fetch` and whatever uses the global agents of `http` and `https`. A client with an agent of its own goes around it.

### An address that cannot be used

- The Run ends with `USER_ACTION_REQUIRED` and `not_started`, and the message names the variable. _aclx choice_, as for a Setting ([ADR 0021](0021-an-app-declares-its-settings-and-a-profile-keeps-their-values.md)): the environment belongs to the person. So `--schema` lists the code for every command of an app.
- That is an address Node refuses, and one that is neither `http:` nor `https:`. _aclx choice_: Node accepts `socks5:`, but then `http` ignores it and `fetch` prints a warning on stderr, where only the Envelope belongs. Going around a proxy that a person has set would be worse than saying so.
- A command under `self` that sends no request runs all the same, `self profile show` among them. For an app's command the framework cannot know, so each one fails.
- Wrong input and a Profile that cannot be chosen are reported first, and a missing `--yes` after it.
- With `NODE_USE_ENV_PROXY=1`, Node itself ends the process for some of these addresses before it runs any program. It prints the address, and no CLI can prevent that.

### The password

An address can hold a password. No message has the value, and the error that Node throws, whose text can be the address, reaches no output. `--debug` prints `***` for the password, also in the form of the `Proxy-Authorization` header, as it does for a [Secret field](0006-each-field-has-one-argv-form-and-sources-never-override.md).

### Where it does not apply

- A Discovery flag neither reads the variables nor loads the code for it ([ADR 0004](0004-discovery-runs-before-the-app-and-context-never-fails.md)).
- `testCli` applies no proxy: the setting is one for the whole process, which is that of the test runner ([ADR 0014](0014-tests-run-a-command-through-the-whole-pipeline-on-a-fake-host.md)).
- Node marks its proxy support as "Active development". One file of the Host uses it, so a change of Node is dealt with there.
