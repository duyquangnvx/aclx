---
"@aclx/core": minor
---

`--output -` with `--all` on a paginated Collection now spools the pages to a fresh directory under the OS temporary directory instead of holding them in memory, and removes it when the Run ends, on failure too; stdout is still written only after the last page, and no Workspace is created. `testCli` takes a `tmpdir` option for the directory a Run sees as the OS temporary directory; by default each client gets a fresh one, removed when it is disposed.
