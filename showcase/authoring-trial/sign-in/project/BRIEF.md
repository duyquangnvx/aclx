# airwave

`airwave` is a command line program for looking after podcast Shows. AI agents run it in a shell on behalf of a person, and decide from its output what to do next. It talks to one HTTP service, which `http-api/` describes.

It works, but it reads its two environment variables by hand, and the person has to find a token and set it. Make the four changes below.

It is built with `@aclx/core`, a TypeScript framework for command line programs that agents call. Where the framework has a way to do something, use that way and not one of your own.

## The project

- Dependencies are installed. The code is in `src/`, and the program starts at `src/main.ts`.
- `npm run typecheck` checks the types. `npm test` compiles to `dist/` and runs the tests, and `node dist/main.js show list` then runs a command.
- Leave `package.json`, `tsconfig.json` and `http-api/` as they are, and install nothing.
- Work in this directory only, and reach nothing over the network but the two services below.
- Nobody can answer questions, so where this page leaves something open, decide it yourself.

## The services

Two copies are running, and you may change anything in them:

| Address            | Token                | Account |
| ------------------ | -------------------- | ------- |
| `{{liveUrl}}`      | `{{liveToken}}`      | Marlow  |
| `{{liveUrl}}`      | `{{newcomerToken}}`  | Reyes   |
| `{{rehearsalUrl}}` | `{{rehearsalToken}}` | Marlow  |

You can play the person who signs in: open the link that the program gives, enter the account's token and choose Approve.

## 1. Several services, each under a name

A person may work with more than one service or account, such as a real one and one to rehearse with. They tell `airwave` about each once and give it a name. From then on, each call can say by that name which one it is for, and needs no environment variables.

The environment variables stay for whoever prefers them:

| Variable             | Meaning                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `AIRWAVE_URL`        | The address of the service                                                               |
| `AIRWAVE_TIMEOUT_MS` | How long to wait for a reply, in whole milliseconds from 1. Optional; 10000 when not set |

An address that is missing, and a value that makes no sense, is reported before anything is sent. A person has to put it right, so the message names the variable.

## 2. Signing in

The person signs in to their account at the service, as `http-api/signing-in.md` describes, and `airwave` acts for them from then on, for as long as the service lets it. The result of signing in says whose account it is.

- Most people sit at the machine that `airwave` runs on and approve there in their browser.
- Some run it on a remote machine and approve on another device.
- Some already have a token from the service. They can hand it over in a file.
- They can sign out again, and the service then forgets the sign-in.
- In CI there is no person. There, `AIRWAVE_TOKEN` and `AIRWAVE_URL` have to be enough.

Without a sign-in, a command that needs an account says so before it sends anything. `airwave service status` needs none, and has to work for someone who has not signed in.

## 3. `airwave show protect <id>`

Sets the password that a listener of a Show has to give. The input for it is called `password`, and has at least 8 characters. The result has the fields of the Show.

The password is the person's secret. Other processes on the machine must not see it, and it must not end up in the shell's history or in what the agent sees. So the caller hands it over in a file or through a pipe, and `airwave` never repeats it.

Setting the same password again changes nothing more, so repeating the command is always safe.

| What happened                                                | The failure                                                              |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ |
| No Show has the ID                                           | It was not found                                                         |
| The Show belongs to another account                          | The caller has no permission                                             |
| The service refuses the connection, or answers 503           | The service is unavailable, and nothing was changed                      |
| The connection closes without a reply, or none comes in time | The service is unavailable, and it is not known whether anything changed |

## 4. Tests

`npm test` passes and covers what you changed. The tests need neither of the services above.

## Done

You are done when `npm run typecheck` and `npm test` pass and the program does everything on this page. Try it against the running services, signing in included.
