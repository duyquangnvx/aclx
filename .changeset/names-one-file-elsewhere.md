---
"@aclx/core": patch
---

Two Artifacts of one Run whose names differ only in case or in their Unicode normal form, such as `A.txt` and `a.txt`, now fail the Run as `INTERNAL` on every system, as two equal names do. On macOS and Windows one used to overwrite the other while the Run succeeded. An Envelope over the Output budget no longer overwrites an Artifact called `Envelope.json` either.

To upgrade: give each output a name that differs in more than that.
