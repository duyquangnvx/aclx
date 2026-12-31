import { gzipSync } from "node:zlib";

import { describe, expect, test } from "vitest";
import { z } from "zod";

import { type HttpClient, httpFail } from "../../http.ts";
import { runRead, startAnswering } from "./tests/service.ts";

const TIDE = { id: "show_tide", title: "Tide Tables" };
const showSchema = z.object({ id: z.string(), title: z.string() });

type ReadRequest = Partial<Omit<Parameters<HttpClient["read"]>[0], "refusals" | "method" | "body">>;

function reading(request: ReadRequest) {
  return async (service: HttpClient) => {
    const found = await service.read({ path: ["shows"], reply: z.json(), ...request });
    return found.ok ? found.value : httpFail(found);
  };
}

describe("the reply", () => {
  test("is what a schema reads from its JSON", async () => {
    const { url, received } = await startAnswering(200, JSON.stringify({ ...TIDE, extra: 1 }));

    const { envelope } = await runRead(url, reading({ reply: showSchema }));

    expect(envelope).toMatchObject({ ok: true, data: TIDE });
    expect(received).toMatchObject([{ method: "GET", path: "/shows" }]);
  });

  test("is what a function makes of its bytes and its headers", async () => {
    const { url } = await startAnswering(206, Uint8Array.of(0x00, 0xff), {
      link: '</shows?page=2>; rel="next"',
    });

    const { envelope } = await runRead(
      url,
      reading({ reply: (body, headers) => ({ bytes: [...body], link: headers.get("Link") }) }),
    );

    expect(envelope).toMatchObject({
      ok: true,
      data: { bytes: [0x00, 0xff], link: '</shows?page=2>; rel="next"' },
    });
  });

  test.each([
    { reply: "is no JSON", body: "<html>" },
    { reply: "does not match the schema", body: JSON.stringify({ id: 7 }) },
    { reply: "is not UTF-8", body: Uint8Array.of(0x22, 0xff, 0x22) },
    { reply: "is empty", body: "" },
    { reply: "is compressed", body: gzipSync(JSON.stringify(TIDE)) },
  ])("ends in INTERNAL when it $reply", async ({ body }) => {
    const { url } = await startAnswering(200, body);

    const { envelope, thrown } = await runRead(url, reading({ reply: showSchema }));

    expect(envelope).toMatchObject({
      ok: false,
      error: { code: "INTERNAL", outcome: "not_applied" },
    });
    expect(String(thrown)).toBe(`Error: Cannot read the reply to GET ${url}/shows, status 200`);
  });

  test("ends in INTERNAL when the function throws, with what it threw as the cause", async () => {
    const { url } = await startAnswering(200, "WEBVTT");
    const cause = new Error("Expected an MP3 file");

    const { envelope, thrown } = await runRead(
      url,
      reading({
        reply: () => {
          throw cause;
        },
      }),
    );

    expect(envelope).toMatchObject({ error: { code: "INTERNAL" } });
    expect(thrown).toMatchObject({ cause });
  });
});

test("a reply schema with an asynchronous check says what to change, in the cause", async () => {
  const { url } = await startAnswering(200, JSON.stringify("tide"));
  const reply = z.string().refine(async () => Promise.resolve(true));

  const { envelope, thrown } = await runRead(url, reading({ reply }));

  expect(envelope).toMatchObject({ error: { code: "INTERNAL" } });
  expect(thrown).toMatchObject({
    message: `Cannot read the reply to GET ${url}/shows, status 200`,
    cause: {
      message: expect.stringContaining(
        "Make every .refine() and .transform() in it synchronous",
      ) as unknown,
    },
  });
});

describe("the address", () => {
  test.each([
    { base: "", path: ["shows", "a/b c?d#é%"], sent: "/shows/a%2Fb%20c%3Fd%23%C3%A9%25" },
    { base: "/api/v1", path: ["shows", "..."], sent: "/api/v1/shows/..." },
    { base: "/api/", path: ["shows"], sent: "/api/shows" },
    { base: "/api/", path: [], sent: "/api" },
  ])("is $sent for $path under '$base'", async ({ base, path, sent }) => {
    const { url, received } = await startAnswering(200, "null");

    const { exitCode } = await runRead(`${url}${base}`, reading({ path }));

    expect(exitCode).toBe(0);
    expect(received.map((request) => request.path)).toEqual([sent]);
  });

  test("has the query, without what is undefined", async () => {
    const { url, received } = await startAnswering(200, "null");

    await runRead(url, reading({ query: { limit: 20, title: "a&b=ü", cursor: undefined } }));

    expect(received.map(({ path }) => path)).toEqual(["/shows?limit=20&title=a%26b%3D%C3%BC"]);
  });

  test.each(["", ".", "..", "\ud800"])(
    "refuses the segment %j, and nothing is sent",
    async (segment) => {
      const { url, received } = await startAnswering(200, "null");

      const { envelope, thrown } = await runRead(url, reading({ path: ["shows", segment] }));

      expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_applied" } });
      expect(String(thrown)).toContain(`got ${JSON.stringify(segment)}`);
      expect(received).toEqual([]);
    },
  );
});

const token = async () => "token-ana";

describe("the headers", () => {
  test("hold the token, the fixed ones and that the reply must not be compressed", async () => {
    const { url, received } = await startAnswering(200, "null");
    const headers = { "User-Agent": "pod-yard", Authorization: "Basic b2xk" };

    await runRead(url, reading({}), { client: { token, headers } });

    expect(received).toMatchObject([
      {
        headers: {
          authorization: "Bearer token-ana",
          "user-agent": "pod-yard",
          "accept-encoding": "identity",
        },
      },
    ]);
  });

  test.each([
    { without: "a request that asks for none", client: { token }, request: { token: false } },
    { without: "a client that has none", client: {}, request: {} },
  ] as const)("hold no token for $without", async ({ client, request }) => {
    const { url, received } = await startAnswering(200, "null");

    const { exitCode } = await runRead(url, reading(request), { client });

    expect(exitCode).toBe(0);
    expect(received).toHaveLength(1);
    expect(received[0]?.headers).not.toHaveProperty("authorization");
  });

  test.each([
    { header: "authorization", client: { token: async () => "hunter2\nhunter3" } },
    { header: "x-api-key", client: { headers: { "x-api-key": "hunter2\nhunter3" } } },
  ])("name $header and not its value when that cannot be sent", async ({ header, client }) => {
    const { url, received } = await startAnswering(200, "[]");

    const { envelope, stderr, thrown } = await runRead(url, reading({}), {
      client,
      argv: ["--debug"],
    });

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_applied" } });
    expect(String(thrown)).toBe(
      `TypeError: A request expected its header '${header}' to be text that HTTP can send, without a line break inside`,
    );
    expect(stderr).not.toContain("hunter");
    expect(received).toEqual([]);
  });

  test("ask for a token for each request", async () => {
    const { url, received } = await startAnswering(200, "null");
    let asked = 0;

    await runRead(
      url,
      async (service) => {
        await service.read({ path: ["shows"], reply: z.json() });
        await service.read({ path: ["status"], reply: z.json(), token: false });
        await service.read({ path: ["shows"], reply: z.json() });
        return null;
      },
      { client: { token: async () => `token-${String((asked += 1))}` } },
    );

    expect(received.map(({ headers }) => headers["authorization"])).toEqual([
      "Bearer token-1",
      undefined,
      "Bearer token-2",
    ]);
  });
});

describe("createHttpClient", () => {
  test.each([
    { url: "podcasts.example.com" },
    { url: "ftp://podcasts.example.com" },
    { url: "https://ana:hunter2@podcasts.example.com" },
    { url: "https://podcasts.example.com/?key=hunter2" },
    { url: "https://podcasts.example.com/#hunter2" },
  ])("refuses the url $url without repeating it", async ({ url }) => {
    const { envelope, thrown } = await runRead(url, () => null);

    expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_started" } });
    expect(String(thrown)).toMatch(/^TypeError: createHttpClient\(\) expected url to be/u);
    expect(String(thrown)).not.toContain("hunter2");
  });

  test.each([0, 1.5, Number.NaN, 2 ** 31])(
    "refuses a timeoutMs of %d, which a timer cannot keep",
    async (timeoutMs) => {
      const { envelope, thrown } = await runRead("http://127.0.0.1", () => null, {
        client: { timeoutMs },
      });

      expect(envelope).toMatchObject({ error: { code: "INTERNAL", outcome: "not_started" } });
      expect(String(thrown)).toContain(`from 1 to 2147483647, got ${String(timeoutMs)}`);
    },
  );
});
