import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { request } from "node:http";

const server = new McpServer({ name: "air", version: "0.3.0" });
server.registerTool(
  "run",
  {
    description:
      "Run Bash in the approved cloud repository. Each invocation starts in the checkout. Returns combined output and exit status.",
    inputSchema: { command: z.string().min(1).max(32000) },
  },
  async ({ command }) =>
    new Promise((resolve, reject) => {
      const req = request(
        { socketPath: process.argv[2], method: "POST" },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () =>
            resolve({
              isError: res.statusCode !== 200,
              content: [{ type: "text", text }],
            }),
          );
          res.on("error", reject);
        },
      );
      req.on("error", reject);
      req.end(command);
    }),
);
await server.connect(new StdioServerTransport());
