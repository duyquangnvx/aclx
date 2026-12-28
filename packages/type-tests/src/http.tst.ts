import { defineCommand, fail, type SignedInView, type Suggestion } from "@aclx/core";
import {
  createHttpClient,
  HTTP_ERRORS,
  type HttpClient,
  type HttpFailure,
  type HttpResult,
  httpFail,
  type RequestOutcome,
} from "@aclx/core/http";
import { describe, expect, test } from "tstyche";
import { z } from "zod";

declare const service: HttpClient;
declare const look: Suggestion;
declare const progress: string | undefined;

interface Chapter {
  readonly title: string;
  readonly startsAt?: number | undefined;
}

interface NewShow {
  readonly title: string;
  readonly tags: readonly string[];
  readonly chapters?: readonly Chapter[];
}

interface DatedShow extends NewShow {
  readonly created: Date;
}

declare const newShow: NewShow;
declare const dated: DatedShow;
declare const anything: object;
declare const sendNothing: () => null;
declare const anyBody: NonNullable<Parameters<HttpClient["write"]>[0]["body"]>;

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

  test("takes the token of the factory, and calls it with a refused one or with nothing", () => {
    type OfFactory = SignedInView<{ readonly url: z.ZodURL }>["token"];
    type Token = NonNullable<Parameters<typeof createHttpClient>[0]["token"]>;
    expect<OfFactory>().type.toBeAssignableTo<Token>();
    expect<Token>().type.not.toBeAssignableFrom<
      (options: { readonly refused: string }) => Promise<string>
    >();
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

describe("read with a body", () => {
  test("sends it with POST alone", () => {
    const request = { path: [], reply: showSchema } as const;
    expect(service.read).type.toBeCallableWith({ ...request, method: "POST", body: { q: "a" } });
    expect(service.read).type.not.toBeCallableWith({ ...request, body: { q: "a" } });
    expect(service.read).type.not.toBeCallableWith({ ...request, method: "PUT" });
  });
});

describe("write", () => {
  const request = { method: "POST", path: ["shows"], reply: showSchema } as const;

  test("says in outcome whether the change was made", async () => {
    const written = await service.write({ ...request, refusals: [409] });
    if (written.ok) {
      expect(written.value).type.toBe<Show>();
      return;
    }
    expect(written).type.toBe<HttpFailure<409, "unknown">>();
    expect(written.outcome).type.toBe<"not_applied" | "unknown">();
  });

  test("says of a Refusal that nothing was changed", async () => {
    const written = await service.write({ ...request, refusals: [409] });
    if (written.ok) return;
    if (written.reason === "refused") expect(written.outcome).type.toBe<"not_applied">();
    if (written.reason !== "unavailable") return;
    expect(written.outcome).type.toBe<RequestOutcome>();
    expect(written.refusal).type.toBe<number | string | undefined>();
  });

  test("lets a request say whether it is idempotent, as a read does", () => {
    expect(service.write).type.toBeCallableWith({ ...request, idempotent: true });
    expect(service.write).type.toBeCallableWith({ ...request, method: "PUT", idempotent: false });
    expect(service.read).type.toBeCallableWith({ path: [], reply: showSchema, idempotent: false });
  });

  test("needs a method that changes something", () => {
    expect(service.write).type.not.toBeCallableWith({ path: [], reply: showSchema });
    expect(service.write).type.not.toBeCallableWith({ ...request, method: "GET" });
  });

  test("takes a body that JSON can hold, and members that are undefined", () => {
    const input: { title: string; tags: readonly string[]; cover?: string | undefined } = {
      title: "Tide",
      tags: [],
    };
    expect(service.write).type.toBeCallableWith({ ...request, body: input });
    expect(service.write).type.toBeCallableWith({ ...request, body: [1, null, { a: true }] });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: JSON.stringify(input) });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: { at: new Date() } });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: new Map() });
  });

  test("takes a body of a declared interface, down to its members", () => {
    expect(service.write).type.toBeCallableWith({ ...request, body: newShow });
    expect(service.write).type.toBeCallableWith({ ...request, body: [newShow] });
    expect(service.write).type.toBeCallableWith({ ...request, body: { show: newShow } });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: dated });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: [undefined] });
  });

  test("takes no body that JSON would write without a part of it", () => {
    expect(service.write).type.not.toBeCallableWith({ ...request, body: sendNothing });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: { sendNothing } });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: Promise.resolve(newShow) });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: new URL("https://a.b") });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: anything });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: { anything } });
  });

  test("infers the result beside the body", async () => {
    const written = await service.write({ ...request, body: newShow, refusals: [409] });
    if (!written.ok) expect(written).type.toBe<HttpFailure<409, "unknown">>();
    else expect(written.value).type.toBe<Show>();
  });

  test("takes bytes, a Blob and a form, and nothing that can be read only once", () => {
    expect(service.write).type.toBeCallableWith({ ...request, body: new Uint8Array() });
    expect(service.write).type.toBeCallableWith({ ...request, body: new Blob() });
    expect(service.write).type.toBeCallableWith({ ...request, body: new FormData() });
    expect(service.write).type.toBeCallableWith({ ...request, body: anyBody });
    expect(anyBody).type.toBeAssignableFrom(new Blob());
    expect(service.write).type.not.toBeCallableWith({ ...request, body: new ReadableStream() });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: new ArrayBuffer(1) });
    expect(service.write).type.not.toBeCallableWith({ ...request, body: new URLSearchParams() });
  });

  test("takes the Idempotency key of a command, which may be undefined", () => {
    const idempotencyKey: string | undefined = undefined;
    expect(service.write).type.toBeCallableWith({ ...request, idempotencyKey });
  });

  test("lets a client declare only server errors as not applied", () => {
    const options = {
      service: "GitHub",
      url: "",
      timeoutMs: 1,
      signal: new AbortController().signal,
    };
    expect(createHttpClient).type.toBeCallableWith({ ...options, notAppliedStatuses: [503] });
    expect(createHttpClient).type.not.toBeCallableWith({ ...options, notAppliedStatuses: [200] });
  });
});

async function readAny() {
  const found = await service.read({ path: [], reply: showSchema });
  return found.ok ? found.value : httpFail(found);
}

async function readAfterAChange() {
  const found = await service.read({ path: [], reply: showSchema });
  return found.ok ? found.value : httpFail(found, { applied: "Created." });
}

async function writeAny() {
  const written = await service.write({ method: "POST", path: [], reply: showSchema });
  return written.ok ? written.value : httpFail(written, { command: look });
}

function writeFailure(failure: HttpFailure<403 | 404, "unknown">) {
  if (failure.reason !== "refused") return httpFail(failure, { message: "No." });
  return fail("NOT_FOUND", { message: failure.message, outcome: failure.outcome });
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

  test("reports a write from every command that changes something, and from no read", () => {
    const writing = { ...reading, errors: HTTP_ERRORS, run: writeAny } as const;
    for (const idempotency of ["none", "natural", "keyed"] as const) {
      expect(defineCommand).type.toBeCallableWith({
        ...writing,
        execution: { effect: "write", idempotency },
      });
    }
    expect(defineCommand).type.not.toBeCallableWith(writing);
  });

  test("is partial when the command says what it changed before", async () => {
    const written = await service.write({ method: "POST", path: [], reply: showSchema });
    const found = await service.read({ path: [], reply: showSchema });
    if (written.ok || found.ok) return;
    expect(httpFail(written, { partial: "Created." }).outcome).type.toBe<"partial">();
    expect(httpFail(found, { partial: "Created." }).outcome).type.toBe<"partial">();
    expect(httpFail(written, { partial: undefined }).outcome).type.toBe<
      "not_applied" | "unknown"
    >();
    expect(httpFail(written, { partial: progress }).outcome).type.toBe<
      "not_applied" | "partial" | "unknown"
    >();
  });

  test("is applied when the command says that its change was made", async () => {
    const written = await service.write({ method: "POST", path: [], reply: showSchema });
    const found = await service.read({ path: [], reply: showSchema });
    if (written.ok || found.ok) return;
    expect(httpFail(written, { applied: "Created." }).outcome).type.toBe<"applied">();
    expect(httpFail(found, { applied: "Created." }).outcome).type.toBe<"applied">();
    expect(httpFail(found, { applied: progress }).outcome).type.toBe<"applied" | "not_applied">();
  });

  test("takes no message that would hide what came of the last request", async () => {
    const written = await service.write({ method: "POST", path: [], reply: showSchema });
    if (written.ok) return;
    expect(httpFail).type.toBeCallableWith(written, { applied: "Created.", command: look });
    expect(httpFail).type.not.toBeCallableWith(written, { applied: "Created.", message: "No." });
    expect(httpFail).type.not.toBeCallableWith(written, { applied: "All.", partial: "Some." });
    expect(httpFail).type.toBeCallableWith(written, { partial: "Created.", command: look });
    expect(httpFail).type.not.toBeCallableWith(written, { partial: "Created.", message: "No." });
  });

  test("reports no change from a command that only reads", () => {
    const command = { ...reading, errors: HTTP_ERRORS, run: readAfterAChange } as const;
    expect(defineCommand).type.not.toBeCallableWith(command);
    expect(defineCommand).type.toBeCallableWith({
      ...command,
      execution: { effect: "write", idempotency: "none" },
    });
  });

  test("keeps the outcome of a write in what a helper returns", () => {
    expect<ReturnType<typeof writeFailure>["outcome"]>().type.toBe<RequestOutcome>();
  });
});
