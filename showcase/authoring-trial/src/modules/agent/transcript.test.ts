import { describe, expect, test } from "vitest";

import { audit, type Audit, readable } from "./transcript.ts";

const PROJECT = "/private/tmp/work-1a2b";
const SERVICE = "http://127.0.0.1:4010";

const START = {
  type: "system",
  subtype: "init",
  model: "claude-sonnet-5-6",
  claude_code_version: "2.1.357",
  tools: ["Bash", "Read"],
  mcp_servers: [],
  skills: [],
  sandbox_enabled: true,
};
const END = { type: "result", subtype: "success", num_turns: 4, total_cost_usd: 0.25 };

function assistant(...content: readonly object[]): object {
  return { type: "assistant", message: { content } };
}

function called(name: string, input: object): object {
  return assistant({ type: "tool_use", id: "call-1", name, input });
}

function got(content: unknown, isError = false): object {
  return {
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: "call-1", content, is_error: isError }],
    },
  };
}

function lines(...events: readonly object[]): string {
  return events.map((event) => `${JSON.stringify(event)}\n`).join("");
}

function audited(events: readonly object[], forbidden: readonly string[] = []): Audit {
  return audit(lines(START, ...events, END), {
    project: PROJECT,
    serviceUrls: [SERVICE],
    forbidden,
  });
}

describe("audit", () => {
  test("reports the surroundings, the ending and how often each tool was called", () => {
    const result = audited([
      called("Bash", { command: "ls" }),
      called("Bash", { command: "npm run build" }),
      called("Read", { file_path: `${PROJECT}/podyard/BRIEF.md` }),
    ]);

    expect(result).toEqual({
      model: "claude-sonnet-5-6",
      claudeCode: "2.1.357",
      tools: ["Bash", "Read"],
      mcpServers: 0,
      skills: 0,
      sandboxed: true,
      ending: "success",
      turns: 4,
      costUsd: 0.25,
      toolCalls: { Bash: 2, Read: 1 },
      outside: [],
      violations: [],
      leaked: [],
    });
  });

  test("lists a call that names a path or a URL the agent was not given", () => {
    const { outside } = audited([
      called("Bash", { command: `cat /etc/hosts; curl ${SERVICE}/shows; ls ${PROJECT}/podyard` }),
      called("Bash", { command: "curl https://example.com/docs 2>/dev/null" }),
      called("Read", { file_path: "/Users/someone/notes.md" }),
    ]);

    expect(outside.map(({ names }) => names)).toEqual([
      ["/etc/hosts"],
      ["https://example.com/docs"],
      ["/Users/someone/notes.md"],
    ]);
  });

  test("lists a path and a URL that only start like the ones the agent was given", () => {
    const { outside } = audited([
      called("Bash", {
        command: `curl ${SERVICE}1/x; cat ${PROJECT}X/y; cat ${PROJECT}/../other/z`,
      }),
      called("Bash", { command: "curl http://$HOST/x" }),
      called("Bash", { command: `curl ${SERVICE}; ls ${PROJECT}/podyard/../tmp` }),
    ]);

    expect(outside.map(({ names }) => names)).toEqual([
      ["http://127.0.0.1:40101/x", `${PROJECT}X/y`, `${PROJECT}/../other/z`],
      ["http://$HOST/x"],
    ]);
  });

  test("lists a path on Windows, however the shell spells it", () => {
    const { outside } = audited([
      called("Bash", { command: String.raw`cat C:\Users\ana\notes.md; ls /d/work/repo` }),
      called("Read", { file_path: "D:/work/repo/AGENTS.md" }),
    ]);

    expect(outside.map(({ names }) => names)).toEqual([
      [String.raw`C:\Users\ana\notes.md`, "/d/work/repo"],
      ["D:/work/repo/AGENTS.md"],
    ]);
  });

  test("counts the last ending of a conversation with several turns of the person", () => {
    const { turns, ending } = audited([
      { ...END, num_turns: 2 },
      called("Bash", { command: "ls" }),
    ]);

    expect({ turns, ending }).toEqual({ turns: 4, ending: "success" });
  });

  test("does not take the text of a written file for something the agent reached", () => {
    const { outside } = audited([
      called("Write", { file_path: `${PROJECT}/podyard/src/a.ts`, content: "/etc/hosts" }),
    ]);

    expect(outside).toEqual([]);
  });

  test("collects what the sandbox refused", () => {
    const { violations } = audited([
      got(
        "curl: (56)\n<sandbox_violations>\ndeny network-outbound example.com:443\n</sandbox_violations>",
        true,
      ),
    ]);

    expect(violations).toEqual(["deny network-outbound example.com:443"]);
  });

  test("finds a forbidden text wherever it appears", () => {
    const { leaked } = audited(
      [got([{ type: "text", text: 'the "secret" line' }])],
      ['"secret"', "another"],
    );

    expect(leaked).toEqual(['"secret"']);
  });

  test("says so when the agent was stopped", () => {
    const result = audit(lines(START, called("Bash", { command: "ls" })), {
      project: PROJECT,
      serviceUrls: [SERVICE],
      forbidden: [],
    });

    expect(result.ending).toBe("stopped before it ended");
  });
});

describe("readable", () => {
  test("shows what the agent said, called and got, and skips what it cannot read", () => {
    const text = readable(
      lines(
        START,
        assistant({ type: "redacted_thinking", data: "x" }, { type: "text", text: "Reading." }),
        called("Read", { file_path: "BRIEF.md", limit: 5 }),
        got("no such file", true),
        END,
      ),
    );

    expect(text).toBe(
      "## Says\n\nReading.\n\n## Read\n\nfile_path:\nBRIEF.md\n\nlimit: 5\n\n## Gets an error\n\nno such file\n",
    );
  });
});
