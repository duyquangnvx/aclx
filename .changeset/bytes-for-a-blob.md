---
"@aclx/core": minor
---

The `bytes()` of a file that a command takes with `t.file()`, `t.image()` or a type of its own returns a `Uint8Array<ArrayBuffer>`, so `new Blob([await photo.bytes()], { type: photo.mimeType })` needs no cast.

To upgrade: code that makes a `FileSource`, an `ImageSource` or an `OpenedFile` itself, such as a test, gives its `bytes()` that type too.
