import type { HttpClient, HttpResult } from "@aclx/core/http";

import type { ResourceId } from "../../modules/service-client/resource-id.ts";
import { type Show, showSchema } from "./show.ts";

export async function getShow(
  service: HttpClient,
  id: ResourceId,
): Promise<HttpResult<Show, 403 | 404>> {
  return service.read({
    path: ["shows", id],
    reply: showSchema,
    refusals: [403, 404],
  });
}
