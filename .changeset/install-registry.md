---
"@aclx/core": minor
---

`defineCli` takes `installRegistry`, the address that users install the CLI from when it is not the one it is published to, such as a mirror. `self update-check`, its install command and the line in an installed skill then name this address, and `publishConfig` is not read for them. `defineCli` throws for one that is no plain `http` or `https` address. A CLI without it behaves as before. The page `docs/publishing.md` says when to set it.
