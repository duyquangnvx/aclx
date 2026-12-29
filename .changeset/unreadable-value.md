---
"@aclx/core": patch
---

The docs say when replacing a value is `destructive`: when the caller could not have read the earlier one and put it back, such as a password that the service never returns. The samples that replace a photo and a manual declare it. Nothing in the package behaves differently.
