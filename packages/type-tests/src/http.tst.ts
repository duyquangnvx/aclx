import { defineCommand, fail } from "@aclx/core";
import {
  createHttpClient,
  HTTP_ERRORS,
  type HttpClient,
  type HttpFailure,
  type HttpResult,
  httpFail,
} from "@aclx/core/http";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

declare const service: HttpClient;

const showSchema = z.object({
  id: z.string(),
  created: z.string().transform((text) => text.length),
});
type Show = z.output<typeof showSchema>;

const PROCESSING = "https://podcasts.example.com/errors/processing";

const reading = {
  description: "Read a Show",
  input: { id: z.string() },
  output: z.object({ id: z.string(), created: z.number() }),
  execution: { effect: "read" },
} as const;

async function getShow(id: string): Promise<HttpResult<Show, 403 | 404>> {
  return service.read({ path: ["shows", id], reply: showSchema, refusals: [403, 404] });
}

function resourceFailure(failure: HttpFailure<403 | 404 | 410>) {
  if (failure.reason !== "refused") return httpFail(failure);
  const { refusal, message } = failure;
  return fail(refusal === 403 ? "PERMISSION_DENIED" : "NOT_FOUND", { message });
}

describe("createHttpClient", () => {
  const options = {
    service: "GitHub",
    url: "",
    timeoutMs: 1,
    signal: new AbortController().signal,
  };

  test("needs no token, headers or error reader", () => {
    expect(createHttpClient(options)).type.toBe<HttpClient>();
    expect(createHttpClient).type.toBeCallableWith({ ...options, token: async () => "token" });
    expect(createHttpClient).type.not.toBeCallableWith({
      service: "GitHub",
      url: "",
      timeoutMs: 1,
    });
  });
});

describe("read", () => {
  test("gives what the schema reads", async () => {
    const found = await service.read({ path: [], reply: showSchema });
    if (found.ok) expect(found.value).type.toBe<Show>();
    else expect(found).type.toBe<HttpFailure>();
  });

  test("gives what a function makes of the bytes and the headers", async () => {
    const found = await service.read({
      path: [],
      reply: (body, headers) => {
        expect(body).type.toBe<Uint8Array>();
        expect(headers).type.toBe<Headers>();
        return { size: body.length, link: headers.get("link") };
      },
    });
    if (found.ok) expect(found.value).type.toBe<{ size: number; link: string | null }>();
  });

  test("gives the Refusals that the request lists, by status and by name", async () => {
    const found = await service.read({
      path: [],
      reply: showSchema,
      refusals: [404, PROCESSING],
    });
    if (found.ok || found.reason !== "refused") return;
    expect(found.refusal).type.toBe<404 | typeof PROCESSING>();
    if (found.refusal === 404) return;
    expect(found).type.toBe<Extract<HttpFailure<typeof PROCESSING>, { reason: "refused" }>>();
  });

  test("lists no status that means the same for every request, and none that is no refusal", () => {
    expect(service.read).type.toBeCallableWith({ path: [], reply: showSchema, refusals: [409] });
    expect(service.read).type.not.toBeCallableWith({
      path: [],
      reply: showSchema,
      refusals: [401],
    });
    expect(service.read).type.not.toBeCallableWith({
      path: [],
      reply: showSchema,
      refusals: [407],
    });
    expect(service.read).type.not.toBeCallableWith({
      path: [],
      reply: showSchema,
      refusals: [408],
    });
    expect(service.read).type.not.toBeCallableWith({
      path: [],
      reply: showSchema,
      refusals: [429],
    });
    expect(service.read).type.not.toBeCallableWith({
      path: [],
      reply: showSchema,
      refusals: [503],
    });
  });
});

async function readAny() {
  const found = await service.read({ path: [], reply: showSchema });
  return found.ok ? found.value : httpFail(found);
}

describe("httpFail", () => {
  test("takes no Refusal that the handler forgot", async () => {
    const found = await getShow("show_tide");
    if (found.ok) return;
    expect(httpFail).type.not.toBeCallableWith(found);
    if (found.reason === "refused" && found.refusal === 403) return;
    expect(httpFail).type.not.toBeCallableWith(found);
    if (found.reason === "refused" && found.refusal === 404) return;
    expect(httpFail).type.toBeCallableWith(found);
  });

  test("returns only the codes of HTTP_ERRORS", () => {
    expect<ReturnType<typeof httpFail>["code"]>().type.toBe<(typeof HTTP_ERRORS)[number]>();
  });

  test("is what a command returns that declares its codes", () => {
    defineCommand({
      ...reading,
      errors: [...HTTP_ERRORS, "NOT_FOUND", "PERMISSION_DENIED"],
      run: async ({ input: { id } }) => {
        const found = await getShow(id);
        return found.ok ? found.value : resourceFailure(found);
      },
    });
    defineCommand({
      ...reading,
      errors: HTTP_ERRORS,
      run: async ({ input: { id } }) => {
        const found = await service.read({ path: [id], reply: showSchema });
        return found.ok ? found.value : httpFail(found);
      },
    });
  });

  test("is a type error in a command that does not declare its codes", () => {
    expect(defineCommand).type.not.toBeCallableWith({ ...reading, run: readAny });
    expect(defineCommand).type.not.toBeCallableWith({
      ...reading,
      errors: ["AUTH_REQUIRED", "UNAVAILABLE"],
      run: readAny,
    });
    expect(defineCommand).type.toBeCallableWith({ ...reading, errors: HTTP_ERRORS, run: readAny });
  });
});
