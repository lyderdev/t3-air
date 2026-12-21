import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { spec } from "./server.mjs";
const server = new McpServer({ name: "t3-air", version: "0.3.0" });
function call(op) {
  return async (input) => {
    const token = readFileSync(
      process.env.AIR_STATE_DIR
        ? process.env.AIR_STATE_DIR + "/key"
        : new URL("./.state/key", import.meta.url),
      "utf8",
    );
    const r = await fetch(
      "http://127.0.0.1:" + (process.env.PORT || 4317) + "/agent",
      {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify({ ...input, op }),
      },
    );
    return {
      isError: !r.ok,
      content: [{ type: "text", text: await r.text() }],
    };
  };
}
server.registerTool(
  "request_swarm",
  {
    description:
      "When the user asks to use Air, identify the public GitHub owner/repo from the project origin. Turn their goal into tasks yourself and call this tool once. Each independent task gets a cloud computer. Default to one hour. The approval card appears above the T3 Code message box. Wait for approval there. No separate form is needed. To use the user's own Codex or Claude Code plan, set local=true, model=default and choose codex or claudeAgent. If the user connected that agent under Air → Settings → Keep working when your Mac is off, Modal tasks run the agent entirely in the cloud and keep going while the Mac sleeps or goes offline (list_workspaces shows cloudSignIn). Otherwise each local task controls its cloud checkout from this Mac while it stays awake. For Modal-only automatic tasks use managed=true, provider=modal, agent=codex, model=kimi-k3. Otherwise user chooses how to sign in. No automatic spend.",
    inputSchema: {
      ...spec.shape,
      managed: z
        .boolean()
        .optional()
        .describe("Use Kimi K3 through Codex on Modal, billed to Modal."),
    },
  },
  call("request"),
);
server.registerTool(
  "list_workspaces",
  {
    description:
      "List T3 Air workspace IDs, setup states and pending requests.",
    inputSchema: {},
  },
  call("list"),
);
server.registerTool(
  "request_workspace_action",
  {
    description:
      "Ask the user in T3 Air to link a workspace locally, start a new task (action=task with task text), send its original task (action=send), download changes to their Mac, stop, resume Boat, or retry setup. Never runs before user approval. Use list_workspaces for decisions. No credentials or file contents returned.",
    inputSchema: {
      id: z.string().regex(/^[a-f0-9]{8}$/),
      task: z.string().trim().min(1).max(4000).optional(),
      action: z.enum([
        "link",
        "task",
        "send",
        "patch",
        "stop",
        "resume",
        "retry",
      ]),
    },
  },
  call("control"),
);
await server.connect(new StdioServerTransport());
