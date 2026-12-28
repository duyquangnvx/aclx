---
"@aclx/core": minor
---

The client of `@aclx/core/http` uploads files. The `body` of a request can be a `Uint8Array`, a `Blob` or a `FormData`, beside JSON. A Blob that `openAsBlob` of `node:fs` made is read while it is sent, alone or in a form, and every body has a length and is never chunked. A file that changes or cannot be read to its end ends the Run in `INTERNAL`. An answer that the service gives during the upload, such as a 413, counts also when it closes the connection right after it, except on Windows when the connection is broken.

`httpFail(failure, { partial })` is for a command that changed something before the request that failed. `partial` says what, the message of the failure follows it, and the `outcome` is `partial`.

The `bytes()` of a file that a command takes with `t.file()`, `t.image()` or a type of its own returns a `Uint8Array<ArrayBuffer>`, so `new Blob([await photo.bytes()], { type: photo.mimeType })` needs no cast.

`docs/http.md` describes uploads and commands with several changes.
