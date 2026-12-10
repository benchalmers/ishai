import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createIshaiKernel } from "@ishai/core";
import {
  connectMcpServer,
  createMcpPlugin,
  parseSseJsonRpc,
} from "./index.js";

const startMockHttpMcpServer = async (mode: "json" | "sse" = "json") => {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        id?: number;
        method: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
      };

      if (body.id === undefined) {
        res.writeHead(202);
        res.end();
        return;
      }

      const result =
        body.method === "initialize"
          ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "mock", version: "1.0" } }
          : body.method === "tools/list"
            ? {
                tools: [
                  {
                    name: "echo",
                    description: "Echo input text",
                    inputSchema: { type: "object", properties: { msg: { type: "string" } } },
                  },
                ],
              }
            : body.method === "tools/call"
              ? {
                  content: [
                    {
                      type: "text",
                      text: `http-echo:${String(body.params?.arguments?.msg ?? "")}`,
                    },
                  ],
                }
              : {};

      const payload = JSON.stringify({ jsonrpc: "2.0", id: body.id, result });
      if (mode === "sse") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "mcp-session-id": "sess-http-1",
        });
        res.end(`event: message\ndata: ${payload}\n\n`);
      } else {
        res.writeHead(200, {
          "content-type": "application/json",
          "mcp-session-id": "sess-http-1",
        });
        res.end(payload);
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

const STDIO_MOCK_SCRIPT = [
  "const rl = require('node:readline').createInterface({ input: process.stdin });",
  "rl.on('line', (line) => {",
  "  if (!line.trim()) return;",
  "  const msg = JSON.parse(line);",
  "  if (msg.id === undefined) return;",
  "  let result = {};",
  "  if (msg.method === 'initialize') result = { protocolVersion: '2025-03-26', capabilities: {} };",
  "  if (msg.method === 'tools/list') result = { tools: [{ name: 'ping', description: 'Ping pong', inputSchema: { type: 'object' } }] };",
  "  if (msg.method === 'tools/call') result = { content: [{ type: 'text', text: 'pong:' + JSON.stringify(msg.params.arguments || {}) }] };",
  "  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\\n');",
  "});",
].join("\n");

describe("@ishai/plugin-mcp", () => {
  it("connects to a stdio MCP server, lists tools, and calls a tool", async () => {
    const client = await connectMcpServer("local-stdio", {
      transport: "stdio",
      command: process.execPath,
      args: ["-e", STDIO_MOCK_SCRIPT],
      enabled: true,
    });

    try {
      const tools = await client.listTools();
      expect(tools).toHaveLength(1);
      expect(tools[0]?.name).toBe("ping");

      const output = await client.callTool("ping", { x: 1 });
      expect(output).toContain('pong:{"x":1}');
    } finally {
      await client.close();
    }
  });

  it("connects to Streamable HTTP and SSE MCP servers and registers tools via plugish", async () => {
    const httpServer = await startMockHttpMcpServer("sse");
    try {
      const kernel = createIshaiKernel({ cwd: process.cwd() });
      kernel.register(
        createMcpPlugin({
          servers: {
            remote: {
              transport: "http",
              url: httpServer.url,
              enabled: true,
            },
          },
        }),
      );

      await kernel.start();
      const tool = kernel.registry.getTool("mcp:remote:echo");
      expect(tool).toBeDefined();
      const result = await tool!.execute({ msg: "hello" }, { cwd: process.cwd() });
      expect(result).toBe("http-echo:hello");
      await kernel.stop();
    } finally {
      await httpServer.close();
    }
  });

  it("parses SSE JSON-RPC data payloads and supports plain JSON HTTP mode", async () => {
    const parsed = parseSseJsonRpc('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n');
    expect(parsed.id).toBe(1);
    expect(() => parseSseJsonRpc("event: ping\n\n")).toThrow(/Empty SSE/);

    const jsonServer = await startMockHttpMcpServer("json");
    try {
      const client = await connectMcpServer("json-srv", {
        transport: "http",
        url: jsonServer.url,
        enabled: true,
      });
      const tools = await client.listTools();
      expect(tools[0]?.name).toBe("echo");
      expect(await client.callTool("echo", { msg: "plain" })).toBe("http-echo:plain");
      await client.close();
    } finally {
      await jsonServer.close();
    }
  });
});
