export const URL_VARIABLE = "PODYARD_URL";
export const TOKEN_VARIABLE = "PODYARD_TOKEN";
export const TIMEOUT_VARIABLE = "PODYARD_TIMEOUT_MS";

export const DEFAULT_TIMEOUT_MS = 25_000;
export const MAX_TIMEOUT_MS = 120_000;

/** The environment variables `podyard` reads, and what each one holds. */
export const ENVIRONMENT = {
  [URL_VARIABLE]: "The Podcast service's URL. Required",
  [TOKEN_VARIABLE]: "The account's token. Required",
  [TIMEOUT_VARIABLE]: `How long to wait for a reply, in milliseconds from 1 to ${MAX_TIMEOUT_MS}; ${DEFAULT_TIMEOUT_MS} when unset`,
};
