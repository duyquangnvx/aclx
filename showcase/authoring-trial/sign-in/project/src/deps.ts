import { fail, type HostView } from "@aclx/core";

import { createService, type Service } from "./service.js";

const TIMEOUT_MS = 10_000;

export interface AppDeps {
  readonly service: Service;
}

export default function createDeps({ env, signal }: HostView) {
  const url = env["AIRWAVE_URL"];
  if (url === undefined || !URL.canParse(url)) {
    return fail("USER_ACTION_REQUIRED", {
      message: "AIRWAVE_URL must hold the address of the podcast service. Ask the user to set it",
    });
  }
  const token = env["AIRWAVE_TOKEN"];
  if (token === undefined || token === "") {
    return fail("AUTH_REQUIRED", {
      message: "AIRWAVE_TOKEN must hold the account's token. Ask the user to set it",
    });
  }
  return { service: createService({ url, token, timeoutMs: TIMEOUT_MS, signal }) };
}
