---
"@aclx/core": minor
---

A Run removes only the temporary paths it created, and a failure to remove one no longer replaces the Run's result: it adds a `CLEANUP_FAILED` warning to `meta.warnings`, so a failed write stays `ARTIFACT_WRITE_FAILED` and a successful one stays a success.
