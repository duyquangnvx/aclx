import { z } from "zod";

import type { Faults } from "../faults/faults.ts";
import type { Reply } from "../http/reply.ts";
import type { BrowserSignIns } from "./browser.ts";
import type { Decision, DeviceSignIns } from "./device.ts";
import { donePage, formPage, redirect, refusalPage } from "./pages.ts";
import { readParameters } from "./protocol.ts";

const BROWSER_PATH = "/authorize";
const DEVICE_PATH = "/device";
const DONE_PATH = "/device/done";

const USER_CODE_FIELD = "user_code";
const formSchema = z.object({
  token: z.string().optional(),
  decision: z.enum(["approve", "deny"]),
});

/** The link of a sign-in, taken apart; `origin` is the address it was sent to. */
export interface SignInLink {
  readonly origin: string;
  readonly pathname: string;
  readonly query: URLSearchParams;
}

type Settled =
  | { readonly ok: true; readonly address: string }
  | { readonly ok: false; readonly reason: string };

/**
 * How a person answers a sign-in: on its page, or through `decide` in a test, which returns the
 * address the browser would go on to.
 */
export interface Person {
  readonly open: (link: SignInLink) => Reply | null;
  readonly submit: (link: SignInLink, form: URLSearchParams) => Reply | null;
  readonly decide: (address: string, decision: Decision) => string;
}

function readForm(form: URLSearchParams, accounts: ReadonlySet<string>): Decision | string {
  const input = readParameters(formSchema, form);
  if (!input.ok) return "Choose Approve or Deny.";
  const { decision, token = "" } = input.value;
  if (decision === "deny") return { kind: "denied" };
  return accounts.has(token)
    ? { kind: "approved", account: token }
    : "No account has this token. Nothing was approved.";
}

function devicePage(userCode: string, problem: string | null): Reply {
  return formPage({ asking: "A program on another device", userCode, problem });
}

export function createPerson(
  accounts: ReadonlySet<string>,
  faults: Pick<Faults<never>, "callOf">,
  browsers: BrowserSignIns,
  devices: DeviceSignIns,
): Person {
  const settleInBrowser = ({ origin, query }: SignInLink, decision: Decision): Settled => {
    const request = { query, issuer: origin };
    const opened = browsers.open(request);
    switch (opened.kind) {
      case "refused":
        return { ok: false, reason: opened.reason };
      case "goes-back":
        return { ok: true, address: opened.address };
      case "asks":
        return {
          ok: true,
          address: browsers.decide(request, decision, faults.callOf("answerBrowserSignIn")),
        };
    }
  };

  const settleOnDevice = (origin: string, userCode: string, decision: Decision): Settled =>
    devices.decide(userCode, decision)
      ? { ok: true, address: `${origin}${DONE_PATH}` }
      : { ok: false, reason: "No sign-in waits under this code. It may have expired." };

  const browserPage = ({ origin, query }: SignInLink, problem: string | null): Reply => {
    const opened = browsers.open({ query, issuer: origin });
    switch (opened.kind) {
      case "refused":
        return refusalPage(opened.reason);
      case "goes-back":
        return redirect(opened.address);
      case "asks":
        return formPage({ asking: opened.clientId, userCode: null, problem });
    }
  };

  return {
    open: (link) => {
      switch (link.pathname) {
        case BROWSER_PATH:
          return browserPage(link, null);
        case DEVICE_PATH:
          return devicePage(link.query.get(USER_CODE_FIELD) ?? "", null);
        case DONE_PATH:
          return donePage();
        default:
          return null;
      }
    },
    submit: (link, form) => {
      const decision = readForm(form, accounts);
      if (link.pathname === BROWSER_PATH) {
        if (typeof decision === "string") return browserPage(link, decision);
        const settled = settleInBrowser(link, decision);
        return settled.ok ? redirect(settled.address) : refusalPage(settled.reason);
      }
      if (link.pathname !== DEVICE_PATH) return null;
      const userCode = form.get(USER_CODE_FIELD) ?? "";
      if (typeof decision === "string") return devicePage(userCode, decision);
      const settled = settleOnDevice(link.origin, userCode, decision);
      return settled.ok ? redirect(settled.address) : devicePage(userCode, settled.reason);
    },
    decide: (address, decision) => {
      if (decision.kind === "approved" && !accounts.has(decision.account)) {
        throw new Error(`Expected the token of an account, got ${decision.account}`);
      }
      const { origin, pathname, searchParams: query } = new URL(address);
      const settled =
        pathname === BROWSER_PATH
          ? settleInBrowser({ origin, pathname, query }, decision)
          : settleOnDevice(origin, query.get(USER_CODE_FIELD) ?? "", decision);
      if (settled.ok) return settled.address;
      throw new Error(
        `Expected the link of a sign-in that waits, got ${address}. ${settled.reason}`,
      );
    },
  };
}
