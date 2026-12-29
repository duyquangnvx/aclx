---
"@aclx/core": patch
---

An installed skill no longer tells an agent to run `npx <bin>` when the CLI is not on `PATH`. `npx` takes that name for a package when the project has no such binary, so it could download and run a stranger's code. The line now says `install it with npm install -g <package>`, with the `name` in the CLI's `package.json` and the registry in its `publishConfig`, unless that is npm's default. It gives no command when the package is `private`, has no name, or names a registry that is no plain `http` or `https` address.

Skills that are already installed keep the old line. After the CLI is released with this version, its users run `<bin> self skills install` again: `self skills status` shows the old copies as `outdated`.
