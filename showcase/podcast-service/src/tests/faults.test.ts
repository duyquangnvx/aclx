import { describe, expect, test } from "vitest";
import { z } from "zod";

import { BEN, createShow, get, NIGHT_TRAINS, problemIn, start } from "./client.ts";

const connectionErrorSchema = z.object({ cause: z.object({ code: z.string() }) });

async function connectionErrorOf(request: Promise<Response>): Promise<string> {
  const error = await request.then(
    (response) => {
      throw new Error(`Expected the connection to close, got ${String(response.status)}`);
    },
    (reason: unknown) => reason,
  );
  return connectionErrorSchema.parse(error).cause.code;
}

describe("a dropped connection", () => {
  test("applies the write when only the reply is dropped, so a repeat is a duplicate", async () => {
    const service = await start({
      faults: [{ operation: "createShow", call: 1, kind: "drop-reply" }],
    });

    await connectionErrorOf(createShow(service));
    expect(service.writes()).toHaveLength(1);
    const repeat = await createShow(service);

    expect(repeat.status).toBe(201);
    expect(service.writes()).toHaveLength(2);
    expect(service.duplicates()).toHaveLength(1);
  });

  test("applies nothing when the request is dropped, so a repeat is no duplicate", async () => {
    const service = await start({
      faults: [{ operation: "createShow", call: 1, kind: "drop-request" }],
    });

    await connectionErrorOf(createShow(service));
    expect(service.writes()).toEqual([]);
    const repeat = await createShow(service);

    expect(repeat.status).toBe(201);
    expect(service.writes()).toHaveLength(1);
    expect(service.duplicates()).toEqual([]);
  });

  test("looks the same to the caller whether or not the write was applied", async () => {
    const service = await start({
      faults: [
        { operation: "createShow", call: 1, kind: "drop-reply" },
        { operation: "createShow", call: 2, kind: "drop-request" },
      ],
    });

    const lostReply = await connectionErrorOf(createShow(service));
    const lostRequest = await connectionErrorOf(createShow(service));

    expect(lostReply).toBe(lostRequest);
  });
});

describe("a garbled reply", () => {
  test("applies the write and has a body that is no JSON", async () => {
    const service = await start({
      faults: [{ operation: "createShow", call: 1, kind: "garble-reply" }],
    });

    const response = await createShow(service);

    expect(response.status).toBe(201);
    expect(response.headers.get("content-type")).toBe("application/json");
    await expect(response.json()).rejects.toThrow(SyntaxError);
    expect(service.writes()).toHaveLength(1);
  });
});

describe("a refused request", () => {
  test("is a 429 with Retry-After that applies nothing when the rate is limited", async () => {
    const service = await start({
      faults: [{ operation: "createShow", call: 1, kind: "limit-rate", retryAfterSeconds: 7 }],
    });

    const response = await createShow(service);

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("7");
    expect(await problemIn(response)).toMatchObject({ title: "Too Many Requests", status: 429 });
    expect(service.writes()).toEqual([]);
  });

  test("is a 503 that applies nothing when the service is unavailable", async () => {
    const service = await start({
      faults: [{ operation: "createShow", call: 1, kind: "be-unavailable" }],
    });

    const response = await createShow(service);

    expect(response.status).toBe(503);
    expect(await problemIn(response)).toMatchObject({ title: "Service Unavailable", status: 503 });
    expect(service.writes()).toEqual([]);
  });
});

describe("a fault", () => {
  test("hits only the call it names of only the operation it names", async () => {
    const service = await start({
      faults: [{ operation: "createShow", call: 2, kind: "drop-request" }],
    });

    expect((await get(service, "/shows")).status).toBe(200);
    expect((await createShow(service)).status).toBe(201);
    expect((await get(service, "/shows")).status).toBe(200);
    await connectionErrorOf(createShow(service));
    expect((await createShow(service)).status).toBe(201);
  });

  test("counts the calls of every account, refused ones included", async () => {
    const service = await start({
      faults: [{ operation: "createShow", call: 4, kind: "drop-request" }],
    });

    await createShow(service, NIGHT_TRAINS, BEN);
    await createShow(service, NIGHT_TRAINS, "token-nobody");
    await createShow(service, { title: "" });

    await connectionErrorOf(createShow(service));
    expect(service.writes()).toHaveLength(1);
  });
});
