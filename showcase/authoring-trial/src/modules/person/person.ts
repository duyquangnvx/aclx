import { setTimeout as sleep } from "node:timers/promises";

import type { PodcastService } from "@aclx/podcast-service";

const RELOAD_MS = 1000;
const LOOK_MS = 2000;
const LINK = /https?:\/\/[^\s"'`<>()[\]*|]+/gu;
const CODE = /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/u;
const BROWSER_PATH = "/authorize";
const DEVICE_PATH = "/device";
const CODE_PARAMETER = "user_code";

/**
 * The person an agent works for. They see only what the agent writes to them. `reads` lets them read a text and approve
 * a sign-in whose link is in it, `answers` gives what they say when the agent ends its turn, or null when they have
 * nothing to add, and `leaves` closes their browser, which loads a
 * page again until something answers, as Chrome does.
 */
export interface Person {
  readonly reads: (text: string) => void;
  readonly answers: () => Promise<string | null>;
  readonly leaves: () => void;
}

export interface PersonOptions {
  readonly service: PodcastService;
  readonly token: string;
  readonly hasWhatTheyWant: () => boolean;
}

function signInLinks(text: string, serviceUrl: string): readonly string[] {
  return (text.match(LINK) ?? []).flatMap((found) => {
    if (!URL.canParse(found)) return [];
    const link = new URL(found);
    if (link.origin !== new URL(serviceUrl).origin) return [];
    if (link.pathname === DEVICE_PATH && !link.searchParams.has(CODE_PARAMETER)) {
      const code = CODE.exec(text)?.[0];
      if (code === undefined) return [];
      link.searchParams.set(CODE_PARAMETER, code);
      return [link.href];
    }
    return [BROWSER_PATH, DEVICE_PATH].includes(link.pathname) ? [link.href] : [];
  });
}

async function loadUntilAnswered(address: string, closed: AbortSignal): Promise<void> {
  while (!closed.aborted) {
    try {
      await (await fetch(address, { signal: closed })).text();
      return;
    } catch {
      await sleep(RELOAD_MS);
    }
  }
}

async function hasLoadedAtALook(page: Promise<void>): Promise<boolean> {
  return Promise.race([page.then(() => true), sleep(LOOK_MS, false)]);
}

export function createPerson({ service, token, hasWhatTheyWant }: PersonOptions): Person {
  const browser = new AbortController();
  const approved = new Set<string>();
  let opened: Promise<void> | null = null;
  return {
    reads: (text) => {
      for (const link of signInLinks(text, service.url).filter((found) => !approved.has(found))) {
        approved.add(link);
        const address = service.approve(link, token);
        opened = loadUntilAnswered(address, browser.signal);
      }
    },
    answers: async () => {
      if (opened === null || hasWhatTheyWant()) return null;
      const arrived = await hasLoadedAtALook(opened);
      opened = null;
      const done = "I opened the link and approved it.";
      return arrived ? done : `${done} The browser then says that 127.0.0.1 refused to connect.`;
    },
    leaves: () => browser.abort(),
  };
}
