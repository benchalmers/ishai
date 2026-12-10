import { z } from "zod";
import type { McpServerConfig } from "@ishai/config";
import type { IshaiPlugin } from "@ishai/core";
import { createHttpMcpClient } from "./http-client.js";
import { createStdioMcpClient } from "./stdio-client.js";
import type { McpClient } from "./types.js";

export interface ConnectMcpOptions {
  readonly onUnauthorized?: () => Promise<Readonly<Record<string, string>> | null>;
}

export const connectMcpServer = async (
  serverName: string,
  config: McpServerConfig,
  options: ConnectMcpOptions = {},
): Promise<McpClient> => {
  if (config.transport === "stdio") {
    return createStdioMcpClient({
      serverName,
      command: config.command,
      args: config.args,
      env: config.env,
    });
  }
  return createHttpMcpClient({
    serverName,
    url: config.url,
    headers: config.headers,
    onUnauthorized: options.onUnauthorized,
  });
};

export const createMcpPlugin = (options: {
  readonly servers: Readonly<Record<string, McpServerConfig>>;
  readonly getOnUnauthorized?: (
    serverName: string,
    config: McpServerConfig,
  ) => (() => Promise<Readonly<Record<string, string>> | null>) | undefined;
}): IshaiPlugin => ({
  id: "@ishai/plugin-mcp",
  version: "0.1.0",
  activate: async ({ services }) => {
    const enabledEntries = Object.entries(options.servers).filter(
      ([, cfg]) => cfg.enabled !== false,
    );

    const clients: McpClient[] = [];

    await enabledEntries.reduce(
      (chain, [serverName, cfg]) =>
        chain.then(async () => {
          const client = await connectMcpServer(serverName, cfg, {
            onUnauthorized: options.getOnUnauthorized?.(serverName, cfg),
          });
          clients.push(client);
          const tools = await client.listTools();
          tools.forEach((tool) => {
            services.registry.registerTool({
              name: `mcp:${serverName}:${tool.name}`,
              description: tool.description ?? `MCP tool ${tool.name} on ${serverName}`,
              category: "exec",
              inputSchema: z.record(z.unknown()),
              execute: async (input) => client.callTool(tool.name, input),
            });
          });
        }),
      Promise.resolve(),
    );

    return {
      dispose: async () => {
        await Promise.all(clients.map((c) => c.close()));
      },
    };
  },
});
