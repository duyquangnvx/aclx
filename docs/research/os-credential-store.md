# Can core reach the OS credential store without a new npm dependency?

Research of 2026-12-26 for `@aclx/core` (Node `^24.16.0 || >=26.1.0`, one runtime dependency).
**[M]** measured on one Windows 11 desktop. **[CI]** read from a public CI log. **[D]** documented or read in source, linked. **[I]** inferred, not tested.

## Verdict

| OS                             | Without a dependency?          | Silent?                                          | Fast?                                                                                           | What breaks it                                                                                                                           |
| ------------------------------ | ------------------------------ | ------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Windows, desktop logon         | Yes [M]                        | Yes [M]                                          | 0.29 s per call, 0.17 s with a cached DLL, under 10 ms through `node:ffi` (Node 26.9+ only) [M] | SSH logon, Constrained Language Mode, secret over 2560 bytes                                                                             |
| macOS, unlocked login keychain | Yes [CI]                       | Yes on a macOS 26.7.3 runner [CI]                | about 0.04 s per call [CI]                                                                      | SSH or locked keychain, agent sandbox, conflicting reports on macOS 26                                                                   |
| Linux                          | No, not on a stock install [D] | Only when the collection is already unlocked [D] | Not measured                                                                                    | `secret-tool` missing even on Ubuntu Desktop, no Secret Service on servers, containers, CI and WSL, locked collection prompts and blocks |

So no single dependency-free route works everywhere. A file store is needed as well, chosen explicitly or by a stated rule.

**Two failures look like "no such item".** They matter most, because code that trusts "not found" may delete a good sign-in:

- macOS: `security` reports every search failure as `errSecItemNotFound`, exit 44.
- Linux: `secret-tool lookup` on a locked item whose prompt is dismissed exits 1 with empty stderr, as for a missing item.

## Prior evidence: agentcli ADR 0028

- Implementation: [`os-credentials.ts`](https://github.com/duyquangnvx/agentcli/blob/main/packages/agentcli/src/auth/os-credentials.ts). [D]
- The macOS and Linux tests (`os-credentials.test.ts`) use a fake tool with invented outcomes. Only `os-credentials.windows.test.ts` reaches a real store, and it is `describe.runIf(win32)`. [D]
- [Check run 48217921527](https://github.com/duyquangnvx/agentcli/actions/runs/48217921527) (2026-12-09): `os-credentials.windows.test.ts` shows `2 skipped` on macos-26-arm64 and on ubuntu-26.04, and `2 tests, 6724ms` passed on windows-2025. [CI]
- **So agentcli proves Windows. Its CI has never touched a real store on macOS or Linux.**
- The ADR's "about 0.3 s warm" on Windows is confirmed [M]. "Seconds on the first run after boot" was not tested.
- Three gaps in that code, from reading it [I]:
  - It maps exit 44 to "no item" without looking at stderr, so a sandboxed macOS call reads as a missing item. ADR 0028 then clears the Token Set.
  - It maps `secret-tool` exit 1 with empty stderr to "no item", which a locked collection can also produce.
  - It checks only the exit code of `secret-tool store`, so it misses the truncation described under Linux.

## Windows

One Windows 11 desktop with real-time antivirus protection, Windows PowerShell 5.1 and Node 26.13.1. Ten warm runs after one discarded, wall time from `spawn` to `close`. The secret held non-ASCII characters and quotes, and went in on stdin as base64.

| Approach (ms: min / median / max)                      | write           | read            | delete          |
| ------------------------------------------------------ | --------------- | --------------- | --------------- |
| A. `Add-Type -TypeDefinition` on every call (agentcli) | 278 / 293 / 679 | 286 / 293 / 342 | 274 / 289 / 397 |
| A. repeated later                                      | 282 / 288 / 738 | 285 / 292 / 322 | 271 / 282 / 289 |
| B. DLL built once (261 ms), then `LoadFrom`            | 167 / 173 / 180 | 167 / 172 / 176 | 162 / 167 / 188 |
| B. repeated later                                      | 162 / 165 / 177 | 165 / 169 / 175 | 157 / 161 / 195 |
| C. WinRT `PasswordVault`, no compile                   | 235 / 246 / 255 | 200 / 207 / 215 | 236 / 247 / 254 |
| D. DPAPI `ProtectedData`, ciphertext in a file         | 192 / 198 / 209 | 192 / 198 / 211 | delete the file |
| E. Console exe built once (292 ms, 6144 bytes)         | 31 / 32 / 34    | 29 / 30 / 31    | 28 / 29 / 30    |
| F. `node:ffi`, in process                              | 5.1 / 7.8 / 8.7 | 5.9 / 6.1 / 6.8 | 0.3 / 0.3 / 0.5 |

Floor: PowerShell that only exits takes 136 / 140 / 141 with `-NoProfile` and 177 / 181 / 187 without it. An empty Node process takes 34 / 38 / 42. [M]

All approaches returned the non-ASCII secret byte for byte. [M]

- **Size limit**: 2560 bytes are stored. 2561 fail with Win32 1783, "The stub received bad data", which does not mention size, so check the length first [M]. Documented as [`CRED_MAX_CREDENTIAL_BLOB_SIZE` (5*512)](https://learn.microsoft.com/en-us/windows/win32/api/wincred/ns-wincred-credentialw) [D].
- **`cmdkey` cannot read** [M]. `/list:<name>` shows target, type and user, no password. With the secret piped to `/pass` it says "added successfully" and stores an **empty** secret. `/pass:<secret>` works but puts the secret in argv.
- **DPAPI** has no such limit (100,000 bytes gave 100,230 of ciphertext) [M]. Only the same user, normally on the same computer, can decrypt [[D](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)].
- **PasswordVault** took 4096 characters and refused 60000 [M]. It can [roam with the Microsoft account and holds 20 credentials per app](https://learn.microsoft.com/en-us/windows/apps/develop/security/credential-locker) [D], a poor fit.
- **Constrained Language Mode**, set by AppLocker or WDAC policy [[D](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_language_modes)]: A, B, C and D all fail. Only `ConvertTo-SecureString` / `ConvertFrom-SecureString`, which is DPAPI, still round-trips [M, simulated in a child process].
- **SSH**: `CredWrite` and `CredRead` return `ERROR_NO_SUCH_LOGON_SESSION` because ["network logon sessions do not have an associated credential set"](https://learn.microsoft.com/en-us/windows/win32/api/wincred/nf-wincred-credwritew) [D]. Users report "Credentials cannot be saved from this logon session" with [key](https://github.com/PowerShell/Win32-OpenSSH/issues/1950) and [password](https://github.com/PowerShell/Win32-OpenSSH/issues/2273) logins. DPAPI is reported to fail with [key logins](https://github.com/PowerShell/Win32-OpenSSH/issues/1935) too. Not reproduced here.
- **No per-app protection**: the credential set belongs to the logon session of the caller's token [[D](https://learn.microsoft.com/en-us/windows/win32/api/wincred/nf-wincred-credreadw)], so any process of the user can read an item [I].
- **B and E keep a loadable binary in a user-writable folder**, which application control may block and which another process could replace [I]. Shipping a prebuilt binary in the package was not evaluated.
- Encoded PowerShell calling `CredRead` may be flagged by endpoint protection [I]. It was not blocked in this test [M].

## `node:ffi`

- **Node 24: absent.** `ERR_UNKNOWN_BUILTIN_MODULE` and `bad option: --experimental-ffi` on 24.16.0 and 24.21.0 [M]. Neither version has an `ffi.md`.
- **Node 26.1.0**: added, "Stability: 1 - Experimental", ["gated by the `--experimental-ffi` flag"](https://github.com/nodejs/node/blob/v26.1.0/doc/api/ffi.md) [D].
- **Node 26.9.0**: ["enable module by default"](https://github.com/nodejs/node/blob/v26.13.1/doc/changelogs/CHANGELOG_V26.md) [D]. Confirmed without a flag on 26.13.1 [M]. [Still Stability 1](https://github.com/nodejs/node/blob/v26.13.1/doc/api/ffi.md) [D].
- **Permission Model**: throws `ERR_ACCESS_DENIED` without `--allow-ffi` [M] [[D](https://github.com/nodejs/node/blob/v26.13.1/doc/api/cli.md)]. Spawning a tool is refused in the same way without `--allow-child-process` [M].
- Prints an `ExperimentalWarning` on stderr, where aclx writes its failure Envelope. `--disable-warning=ExperimentalWarning` or removing the `warning` listener hides it [M].
- Unsafe by its own docs: a wrong signature "can crash the process or corrupt memory" [D].
- The whole-process cost of one `CredReadW` is within noise: 37.4 ms against 37.2 ms for empty Node [M].
- **Verdict**: cannot be the route while the floor includes Node 24 and 26.1 to 26.8. It could later replace the spawned tools on all three systems: `advapi32` [M], Security.framework and `libsecret-1.so.0` [I].
- No other built-in reaches system libraries. `process.dlopen` loads native addons only [I].

## Linux

No Linux system with a credential store was available, so **everything here is from source and documentation**.

- **Not on a stock install** [D]. The [24.04](https://releases.ubuntu.com/24.04/) and [26.04](https://releases.ubuntu.com/26.04/) manifests list `gnome-keyring` and `libsecret-1-0` on Desktop, but not `libsecret-tools`, the package that holds `secret-tool`. Server lists none of them. WSL lists only `dbus-x11`.
- **No D-Bus session** (container, CI, plain server): fails, does not hang. GLib tries `$XDG_RUNTIME_DIR/bus`, then answers ["Cannot autolaunch D-Bus without X11 $DISPLAY"](https://github.com/GNOME/glib/blob/main/gio/gdbusaddress.c). `secret-tool` prints that and exits 1. [D]
- **Locked collection: prompts.** `lookup` finds the item locked and [calls Unlock](https://github.com/GNOME/libsecret/blob/main/libsecret/secret-methods.c), which returns a [prompt shown by the service](https://specifications.freedesktop.org/secret-service/latest/prompts.html). libsecret waits for the completion signal, and its docs say lookup ["may block indefinitely"](https://github.com/GNOME/libsecret/blob/main/libsecret/secret-password.c). [D]
  - With a desktop, the dialog appears there and the command hangs: [cli/cli#14812](https://github.com/cli/cli/issues/14812).
  - With no display, gnome-keyring [cannot start the prompt and dismisses it](https://github.com/GNOME/gnome-keyring/blob/master/daemon/dbus/gkd-secret-prompt.c). `lookup` then returns nothing without an error: **exit 1, empty stderr, the same as a missing item** [I from source].
  - `clear` touches only unlocked items, so clearing a locked one also looks like "nothing matched" [I from source].
- **SSH**: the login keyring is unlocked by [PAM with the login password](https://manpages.opensuse.org/Tumbleweed/gnome-keyring-pam/pam_gnome_keyring.8.en.html), and "when no password was obtained this module does nothing" [D]. A key login therefore leaves it locked, unless a desktop session already unlocked it [I].
- **Truncation**: [`secret-tool store`](https://github.com/GNOME/libsecret/blob/main/tool/secret-tool.c) reads at most 8192 bytes. A longer secret prints "password is too long" but is still stored cut off, with exit 0 [I from source].
- **Two prompt-free designs, both untested** [I]:
  - `secret-tool search` without `--unlock`. The [man page](https://github.com/GNOME/libsecret/blob/main/docs/man/secret-tool.xml) says locked items are skipped, though its output is not made for parsing.
  - A small D-Bus client over `node:net`. [`SearchItems`](https://specifications.freedesktop.org/secret-service/latest/org.freedesktop.Secret.Service.html) returns unlocked and locked items separately, so core could fail with "locked" and never call `Unlock`. It also removes the need for `secret-tool`, at the price of owning a D-Bus implementation.

## macOS

No Mac was available, so everything here is from documentation, source and public CI logs.

- **Reads back silently** [D]. [`security(1)`](https://github.com/apple-oss-distributions/Security/blob/main/SecurityTool/macOS/security.1): "By default, the application which creates an item is trusted to access its data without warning." The creator here is `/usr/bin/security` itself.
- **Public proof on macOS 26.7.3 (25G342)** [CI]. go-keyring's tests drive the real tool (`security -i` to write, `find-generic-password -w` to read). [Run 50680132413](https://github.com/zalando/go-keyring/actions/runs/50680132413), 2026-12-20: `TestSet` 0.14 s, `TestGet` 0.09 s (one write and one read), `TestGetNonExisting` 0.04 s, all passed with nobody present. This is a hosted runner, not a user's Mac.
- **Conflicting report**: one author says `security ... -w` [hangs or exits 36 on macOS 26](https://dev.to/euda1mon1a/macos-tahoe-broke-keychain-cli-reads-novel-findings-from-an-ai-agent-deployment-2p3o). The CI run shows this is not general. The cause is unknown, so a timeout is needed either way.
- **Locked keychain**: Keychain Services [show the Unlock dialog when no password is given](<https://developer.apple.com/documentation/security/seckeychainunlock(_:_:_:_:)>) [D]. Without a GUI session, the error is `errSecInteractionNotAllowed`, exit 36 [I, matches user reports]. Over SSH, users report the login keychain is not usable until `security unlock-keychain`, and some say not even then.
- **Every search failure becomes exit 44.** In [`keychain_find.c`](https://github.com/apple-oss-distributions/Security/blob/main/SecurityTool/macOS/keychain_find.c), a failed search returns no item and the command then reports `errSecItemNotFound` [D]. An extra stderr line appears only when creating the search fails, not when running it fails.
- **Any process of the user can read the item** by calling `security`. [gh's own document](https://github.com/cli/cli/blob/trunk/docs/macos-keyring.md) says so and accepts it [D].
- **`security -i` lines**: at most 4095 bytes. A 4096-byte line can [report success for a failed write](https://github.com/zalando/go-keyring/issues/153) [D].
- **Signals**: Ctrl+C or a kill of the process group also kills `security` mid-write, which [loses a rotated refresh token](https://github.com/zalando/go-keyring/issues/174) [D]. Spawning it in its own process group avoids that.
- Apple calls the file-based keychain, which `security` targets, ["on the road to deprecation"](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains) [D].

## Agent sandboxes

This is the case closest to how aclx CLIs run, and a credential store does badly in it.

- **Claude Code on macOS**: sandboxed commands cannot use the keychain. [#44195](https://github.com/anthropics/claude-code/issues/44195) shows `security` printing "A Module Directory Service error has occurred" and then "could not be found in the keychain". By the source above that is exit 44 [I]. [#87008](https://github.com/anthropics/claude-code/issues/87008) shows `gh` calling a valid token invalid. A maintainer confirmed that the workaround is to run the command outside the sandbox. [D]
- **Codex on Windows**: the `elevated` sandbox [uses dedicated lower-privilege users](https://developers.openai.com/codex/windows) [D]. Another user has another credential set and DPAPI key, so neither store would open [I].
- A file store can be blocked by a sandbox too, but it fails with an ordinary file error.

## What other CLIs do

| CLI        | Today                                                                                                                                                                                                                                    | When no store can be reached                                                                                                                                                                                                                                                               |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `gh`       | OS store through go-keyring; `security` on macOS                                                                                                                                                                                         | [Falls back to a plain-text file](https://cli.github.com/manual/gh_auth_login). An open issue [proposes an error instead](https://github.com/cli/cli/issues/10108). After a failed read, `gh api` [reportedly sends the request unauthenticated](https://github.com/cli/cli/issues/13317). |
| `stripe`   | OS store through go-keyring, [3 s limit per call](https://github.com/stripe/stripe-cli/blob/master/pkg/keyring/keyring.go)                                                                                                               | Falls back to a 0600 plain-text file                                                                                                                                                                                                                                                       |
| `wrangler` | [Plain-text TOML by default](https://developers.cloudflare.com/workers/wrangler/commands/general/). Opt-in `--use-keyring`: AES-256-GCM file with its key in the store                                                                   | File with a warning. An error when forced by variable or, for a missing tool, non-interactive ([source](https://github.com/cloudflare/workers-sdk/blob/main/packages/workers-auth/src/credential-store/resolver.ts))                                                                       |
| `vercel`   | 0600 `auth.json` by default. [Opt-in `keyring` or `auto`](https://github.com/vercel/vercel/blob/main/packages/cli-auth/credentials-store.ts) through `@napi-rs/keyring`                                                                  | `keyring` fails, `auto` uses the file                                                                                                                                                                                                                                                      |
| `aws`      | [Plain-text files](https://docs.aws.amazon.com/cli/latest/userguide/cli-configure-files.html). Opt-in [credential daemon](https://docs.aws.amazon.com/cli/latest/userguide/cli-authentication-credsd.html), developer preview            | Not checked for the daemon                                                                                                                                                                                                                                                                 |
| `az`       | [Encrypted file on Windows, plain text on Linux and macOS](https://learn.microsoft.com/en-us/cli/azure/msal-based-azure-cli); [DPAPI](https://github.com/Azure/azure-cli/blob/dev/src/azure-cli-core/azure/cli/core/auth/persistence.py) | Not applicable                                                                                                                                                                                                                                                                             |
| `gcloud`   | Files in its configuration directory: ["any user with access to your file system can use"](https://docs.cloud.google.com/sdk/docs/authorizing) them                                                                                      | Not applicable                                                                                                                                                                                                                                                                             |

**Wrangler is the closest precedent**, a Node CLI with the same three systems. It spawns `/usr/bin/security` and `secret-tool`, but on Windows it [installs `@napi-rs/keyring` on demand](https://github.com/cloudflare/workers-sdk/blob/main/packages/workers-auth/src/credential-store/key-providers/factory.ts). Keeping only a 32-byte key in the store also removes every size limit above. It passes that key in argv on macOS.

## Rules a dependency-free adapter would need

1. Put a time limit on every call. Reported hangs exist on macOS and Linux.
2. Treat "not found" as proven only by the exact not-found signal: exit 44 with nothing else on stderr on macOS. On Linux, exit 1 with empty stderr is not proof. Never delete a sign-in because of either.
3. Check the size before writing: 2560 bytes on Windows, a 4095-byte line on macOS, under 8192 bytes on Linux. Or store only a key.
4. Pass secrets on stdin, and shield the write from signals to the process group.
5. Give a separate, named error for "store unreachable", with the file store as the stated way out.

## Unproven

- macOS on a user's own Mac, over SSH, with a locked keychain, and the real exit code inside a sandbox.
- Everything about Linux at run time, including timings and the locked-collection behaviour.
- Windows over SSH, under a real WDAC or AppLocker policy, inside the Codex sandbox, and the first call after boot.
- The two prompt-free Linux designs, and `node:ffi` on macOS and Linux.
- Apple's developer forum threads could not be opened (human check), so nothing rests on them.
