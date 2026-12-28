import { defineCommand, fail } from "@aclx/core";
import { HTTP_ERRORS, type HttpClient, type HttpResult, httpFail } from "@aclx/core/http";
import { z } from "zod";

import { resourceIdSchema } from "../../modules/service-client/resource-id.ts";
import { lookupFailure } from "../lookup-failure.ts";
import { pageOf } from "../page.ts";
import { getShow } from "./requests.ts";
import { type Show, showSchema } from "./show.ts";

const LARGEST_PAGE = 100;

async function showsTitled(
  service: HttpClient,
  title: string,
  cursor?: string,
): Promise<HttpResult<readonly Show[]>> {
  const page = await service.read({
    path: ["shows"],
    query: { title, limit: LARGEST_PAGE, cursor },
    reply: pageOf(showSchema),
  });
  if (!page.ok) return page;
  const { items, nextCursor } = page.value;
  if (nextCursor === null) return { ok: true, value: items };
  const rest = await showsTitled(service, title, nextCursor);
  return rest.ok ? { ok: true, value: [...items, ...rest.value] } : rest;
}

export const input = {
  show: z
    .string()
    .min(1)
    .regex(/^\P{Surrogate}*$/u, "Expected text without half of a surrogate pair")
    .describe("The Show's ID, or its exact title, letter case included"),
};

export default defineCommand({
  description: "Look a Show up by its ID, or by its exact title when no Show has that ID",
  input,
  output: showSchema,
  execution: { effect: "read" },
  cli: { positional: ["show"] },
  examples: [{ description: "Look a Show up by its title", input: { show: "Tide Tables" } }],
  errors: [...HTTP_ERRORS, "NOT_FOUND", "AMBIGUOUS", "PERMISSION_DENIED"],
  run: async ({ input: { show }, deps: { service } }) => {
    const asId = resourceIdSchema.safeParse(show);
    if (asId.success) {
      const byId = await getShow(service, asId.data);
      if (byId.ok) return byId.value;
      if (byId.reason !== "refused" || byId.refusal === 403) return lookupFailure(byId);
    }

    const titled = await showsTitled(service, show);
    if (!titled.ok) return httpFail(titled);
    const [first, ...others] = titled.value;
    if (first === undefined) {
      const message = `No Show has the ID or the exact title ${JSON.stringify(show)}`;
      return fail("NOT_FOUND", { message });
    }
    if (others.length === 0) return first;
    return fail("AMBIGUOUS", {
      candidates: titled.value.map(({ id }) => id),
      message: `${titled.value.length} Shows have the title ${JSON.stringify(show)}. Look one up by its ID`,
    });
  },
});
