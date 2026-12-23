---
"@aclx/core": minor
---

`t.image()` now takes a list of formats, such as `t.image({ format: ["png", "jpeg"] })`, in an input and in an output. An input of any other format is `INVALID_INPUT` with a message that names the accepted formats and the one it got, and the `mimeType` of the Source and of the File reference is typed as the media types of the list. An empty list is a type error, and throws where the type is declared.
