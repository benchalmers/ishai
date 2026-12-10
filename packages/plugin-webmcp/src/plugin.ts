import { z } from "zod";
import type { CliaiPlugin } from "@cliai/core";
import { createWebMcpClient, type WebMcpClient } from "./client.js";

export const createWebMcpPlugin = (options: {
  readonly cdpUrl?: string;
  readonly client?: WebMcpClient;
}): CliaiPlugin => ({
  id: "@cliai/plugin-webmcp",
  version: "0.1.0",
  activate: async ({ services }) => {
    const client =
      options.client ??
      createWebMcpClient({
        cdpUrl: options.cdpUrl ?? "http://127.0.0.1:9222",
      });

    const tools = await client.listTools();
    tools.forEach((tool) => {
      services.registry.registerTool({
        name: `webmcp:${tool.name}`,
        description: tool.description ?? `WebMCP browser tool ${tool.name}`,
        category: "exec",
        inputSchema: z.record(z.unknown()),
        execute: async (input) => client.callTool(tool.name, input),
      });
    });
  },
});
