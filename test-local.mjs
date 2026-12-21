import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import http from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { runLocal } from "./local-agent.mjs";
const home = mkdtempSync("/tmp/air-demo-");
let count = 0;
const server = http.createServer(async (req, res) => {
  let raw = "";
  for await (const part of req) raw += part;
  const data = JSON.parse(raw || "{}");
  if (req.url.startsWith("/v1/messages")) {
    const done = JSON.stringify(data.messages).includes("cloud-executed");
    const block = done
      ? { type: "text", text: "Result received" }
      : { type: "tool_use", id: "toolu_123", name: "mcp__air__run", input: {} };
    const msg = {
      type: "message",
      id: "msg_test",
      role: "assistant",
      content: [],
      model: data.model,
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 1 },
    };
    res.writeHead(200, { "content-type": "text/event-stream" });
    const delta = done
      ? { type: "text_delta", text: "Result received" }
      : {
          type: "input_json_delta",
          partial_json: JSON.stringify({ command: "pwd" }),
        };
    for (const obj of [
      { type: "message_start", message: msg },
      {
        type: "content_block_start",
        index: 0,
        content_block: done ? { type: "text", text: "" } : block,
      },
      { type: "content_block_delta", index: 0, delta },
      { type: "content_block_stop", index: 0 },
      {
        type: "message_delta",
        delta: {
          stop_reason: done ? "end_turn" : "tool_use",
          stop_sequence: null,
        },
        usage: { output_tokens: 5 },
      },
      { type: "message_stop" },
    ])
      res.write(
        "event: " + obj.type + "\ndata: " + JSON.stringify(obj) + "\n\n",
      );
    return res.end();
  }
  if (count > 0 && !JSON.stringify(data.input).includes("cloud-executed")) {
    res.writeHead(400).end();
    return;
  }
  const output = count++
    ? {
        id: "msg_dummy",
        type: "message",
        role: "assistant",
        content: [
          { type: "output_text", text: "Result received", annotations: [] },
        ],
        status: "completed",
      }
    : {
        type: "function_call",
        id: "fc_1",
        call_id: "call_1",
        namespace: "mcp__air",
        name: "run",
        arguments: JSON.stringify({ command: "pwd" }),
        status: "completed",
      };
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const obj of [
    {
      type: "response.created",
      response: { id: "resp_test", status: "in_progress" },
    },
    { type: "response.output_item.done", output_index: 0, item: output },
    {
      type: "response.completed",
      response: {
        id: "resp_test",
        status: "completed",
        output: [output],
        usage: { input_tokens: 4, output_tokens: 4, total_tokens: 8 },
      },
    },
  ])
    res.write("event: " + obj.type + "\ndata: " + JSON.stringify(obj) + "\n\n");
  res.end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port;
try {
  const wrapper = home + "/fixture";
  writeFileSync(
    wrapper,
    `#!/bin/sh
exec codex -c 'model_provider="fixture"' -c 'model_providers.fixture.name="Fixture"' -c 'model_providers.fixture.base_url="${base}/v1"' -c 'model_providers.fixture.wire_api="responses"' -c 'model_providers.fixture.env_key="FIXTURE_KEY"' "$@"
`,
    { mode: 0o700 },
  );
  for (const agent of ["codex", "claudeAgent"]) {
    const env = {
      FIXTURE_KEY: "fake",
      HOME: home,
      PATH: process.env.PATH,
      USER: process.env.USER,
      LANG: "en_US.UTF-8",
      CODEX_HOME: home,
      OPENAI_BASE_URL: base + "/v1",
      ANTHROPIC_API_KEY: "fake",
      ANTHROPIC_BASE_URL: base,
      CLAUDE_CONFIG_DIR: home,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    };
    const commands = [];
    const result = await runLocal(
      {
        agent,
        model: agent === "codex" ? "gpt-5.4" : "sonnet",
        until: Date.now() + 20000,
        task: "Test",
        repo: "test/project",
      },
      async (cmd) => {
        commands.push(cmd);
        return "cloud-executed";
      },
      new AbortController().signal,
      () => {},
      { binary: agent === "codex" ? wrapper : "claude", env },
    );
    assert.deepEqual(commands, ["pwd"]);
    assert.equal(result, "Result received");
    console.log(
      agent + " round trip passed with local inference and cloud fixtures.",
    );
  }
} finally {
  server.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
