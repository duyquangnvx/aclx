import { z } from "zod";

import { readJson, readQuery } from "../http/input.ts";
import { onItem, onPath, type Operation } from "../http/operation.ts";
import { pageOf, pageParameters } from "../http/page.ts";
import { json } from "../http/reply.ts";
import type { ShowStore } from "./store.ts";

const newShowSchema = z.strictObject({ title: z.string().min(1), description: z.string() });
const listSchema = z.strictObject({ title: z.string().optional(), ...pageParameters });

export function showOperations(
  shows: ShowStore,
): Record<"createShow" | "listShows" | "getShow", Operation> {
  return {
    createShow: onPath("POST", "/shows", async ({ token, body, create }) => {
      const input = readJson(newShowSchema, body);
      if (!input.ok) return input.reply;
      const show = await create(input.value, () => shows.create(token, input.value));
      return json(201, show);
    }),
    listShows: onPath("GET", "/shows", ({ token, query }) => {
      const input = readQuery(listSchema, query);
      if (!input.ok) return input.reply;
      const { title } = input.value;
      const page = pageOf(
        shows.list(token),
        (show) => title === undefined || show.title === title,
        input.value,
      );
      return page.ok ? json(200, page.value) : page.reply;
    }),
    getShow: onItem("GET", "/shows", "", ({ token }, id) => {
      const show = shows.find(token, id);
      return show.ok ? json(200, show.value) : show.reply;
    }),
  };
}
