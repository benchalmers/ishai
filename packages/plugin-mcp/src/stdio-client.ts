import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { JsonRpcResponse, McpClient, McpToolInfo } from "./types.js";
import { extractMcpToolOutput } from "./types.js";

export interface StdioMcpOptions {
  readonly serverName: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

export const createStdioMcpClient = async (
  options: StdioMcpOptions,
): Promise<McpClient> => {
  const child = spawn(options.command, [...options.args], {
    stdio: ["pipe", "pipe", "pipe"],
    env: options.env ? { ...process.env, ...options.env } : process.env,
  });

  const pending = new Map<
    number,
    {
      readonly resolve: (value: unknown) => void;
      readonly reject: (reason: Error) => void;
    }
  >();

  let nextId = 1;

  const rl = createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed) as JsonRpcResponse;
      if (msg.id === undefined) return;
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      if (msg.error) {
        waiter.reject(new Error(`MCP error (${msg.error.code}): ${msg.error.message}`));
      } else {
        waiter.resolve(msg.result);
      }
    } catch {
      // Ignore non-JSON stdout noise from child server
    }
  });

  const sendRequest = (method: string, params?: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = nextId;
      nextId += 1;
      pending.set(id, { resolve, reject });
      const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
      child.stdin.write(`${payload}\n`);
    });

  const sendNotification = (method: string, params?: unknown): void => {
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params });
    child.stdin.write(`${payload}\n`);
  };

  await sendRequest("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "ishai", version: "0.1.0" },
  });
  sendNotification("notifications/initialized", {});

  return {
    serverName: options.serverName,
    listTools: async () => {
      const result = (await sendRequest("tools/list", {})) as {
        readonly tools?: readonly McpToolInfo[];
      };
      return result?.tools ?? [];
    },
    callTool: async (toolName, args) => {
      const result = await sendRequest("tools/call", {
        name: toolName,
        arguments: args,
      });
      return extractMcpToolOutput(result);
    },
    close: async () => {
      rl.close();
      child.kill();
      pending.forEach((waiter) => waiter.reject(new Error("MCP client closed")));
      pending.clear();
    },
  };
};
