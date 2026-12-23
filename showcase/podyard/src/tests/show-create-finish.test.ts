import { setTimeout as delay } from "node:timers/promises";

import { assertFail, assertOk, type TestClient } from "@aclx/core/testing";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { TIDE_TABLES } from "./episodes.ts";
import { HOLD_MS, TIMEOUT_ENV } from "./faults.ts";
import { ANA, start } from "./start.ts";

const LATE_MS = 3000;
const SURELY_ARRIVED_MS = LATE_MS + 500;
const SLOW_TEST_MS = 20_000;

const LOST = [
  { reply: "a dropped reply", fault: { kind: "drop-reply" } },
  { reply: "a dropped request", fault: { kind: "drop-request" } },
  {
    reply: "a timeout after the write",
    fault: { kind: "hold-reply", holdMs: HOLD_MS, apply: "before" },
  },
  {
    reply: "a timeout before the write",
    fault: { kind: "hold-reply", holdMs: LATE_MS, apply: "after" },
  },
] as const;

const OLDER = [
  { older: "no older Show", shows: [] },
  { older: "an older Show with the same title", shows: [TIDE_TABLES] },
  {
    older: "two older Shows with the same title",
    shows: [TIDE_TABLES, { ...TIDE_TABLES, id: "show_tide_2" }],
  },
] as const;

const foundSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), data: z.object({ id: z.string(), createdAt: z.string() }) }),
  z.object({
    ok: z.literal(false),
    error: z.discriminatedUnion("code", [
      z.object({ code: z.literal("NOT_FOUND") }),
      z.object({
        code: z.literal("AMBIGUOUS"),
        details: z.object({ candidates: z.array(z.string()) }),
      }),
    ]),
  }),
]);

type Show = { readonly id: string; readonly createdAt: string };

async function showsFound(podyard: TestClient, argv: readonly string[]): Promise<readonly Show[]> {
  const { envelope } = await podyard.run(argv);
  const found = foundSchema.parse(envelope);
  if (found.ok) return [found.data];
  if (found.error.code === "NOT_FOUND") return [];
  const each = await Promise.all(
    found.error.details.candidates.map(async (id) => showsFound(podyard, ["show", "get", id])),
  );
  return each.flat();
}

async function finishAsAdvised(
  podyard: TestClient,
  input: { readonly title: string; readonly description: string },
  startedAt: number,
  { message, suggested }: { readonly message: string; readonly suggested: readonly string[] },
): Promise<Show> {
  const newShow = async () => {
    const found = await showsFound(podyard, suggested);
    if (!message.includes("createdAt tells it from an older one")) return found[0];
    return found.find(({ createdAt }) => Date.parse(createdAt) >= startedAt);
  };
  const found = await newShow();
  if (found !== undefined) return found;
  if (message.includes("If it is not there, wait and look again")) {
    return vi.waitFor(
      async () => {
        const late = await newShow();
        if (late === undefined) throw new Error("Expected the Show to arrive");
        return late;
      },
      { timeout: LATE_MS, interval: 200 },
    );
  }
  const again = await podyard.run("show create", input);
  assertOk(again);
  return again.envelope.data;
}

describe.each(OLDER)(
  "following the advice of a show create without a reply, with $older",
  ({ shows }) => {
    test.each(LOST)(
      "after $reply, ends with one new Show",
      async ({ fault }) => {
        const input = { title: "Tide Tables", description: "Season two" };
        const { service, podyard } = await start({
          accounts: [{ ...ANA, shows }],
          env: TIMEOUT_ENV,
          faults: [{ operation: "createShow", call: 1, ...fault }],
        });
        const startedAt = Date.now();
        const failed = await podyard.run("show create", input);
        assertFail(failed, "UNAVAILABLE");
        const { message, recovery } = failed.envelope.error;
        if (recovery.command === undefined) throw new Error("Expected a suggested command");

        const suggested = recovery.argv.slice(1);
        const { id } = await finishAsAdvised(podyard, input, startedAt, { message, suggested });

        if (fault.kind === "hold-reply") {
          await delay(Math.max(0, startedAt + SURELY_ARRIVED_MS - Date.now()));
        }
        expect(service.writes().map((write) => write.id)).toEqual([id]);
        expect(service.duplicates()).toEqual([]);
      },
      SLOW_TEST_MS,
    );
  },
);
