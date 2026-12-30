/** How to use these is in `docs/http.md` of this package, and how to make the client in `docs/connect.md`. */

export { createHttpClient } from "./modules/http-client/client.ts";
export type { HttpClient } from "./modules/http-client/client.ts";
export { HTTP_ERRORS, httpFail } from "./modules/http-client/failure.ts";
export type { HttpFailure, HttpResult, RequestOutcome } from "./modules/http-client/failure.ts";
