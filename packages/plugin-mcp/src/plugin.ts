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

export interface PreparedMcpServer {
  readonly resolvedCfg: McpServerConfig;
  readonly onUnauthorized?: () => Promise<Readonly<Record<string, string>> | null>;
}

export const generateMcpPrompt = (
  servers: Readonly<Record<string, McpServerConfig>>,
  onServers: readonly string[] = [],
): string => {
  const enabledEntries = Object.entries(servers).filter(([, cfg]) => cfg.enabled !== false);
  if (enabledEntries.length === 0) return "";

  const onSet = new Set(onServers);
  const lines = enabledEntries.map(([name, cfg]) => {
    const status = onSet.has(name) ? " [on]" : "";
    const desc = cfg.description ? `: ${cfg.description}` : "";
    return `- **${name}**${status}${desc}`;
  });

  return [
    "## Available MCP Servers",
    "MCP servers listed below are enabled (not connected until turned on). Call `mcp_on` with a server name to connect and load its tools for this session (until compaction), or the user may start a prompt with `/mcp:<server-name>`.",
    "",
    ...lines,
  ].join("\n");
};

export interface LeadingMcpCommand {
  readonly serverName: string;
  readonly remainingInput: string;
}

export const parseLeadingMcpCommand = (
  input: string,
  enabledServerNames: readonly string[],
): LeadingMcpCommand | null => {
  const match = /^\s*\/(?:mcp:)?([a-zA-Z0-9._-]+)(?:\s+([\s\S]*))?$/.exec(input);
  if (!match) return null;
  const serverName = match[1];
  if (!serverName || !enabledServerNames.includes(serverName)) return null;
  return {
    serverName,
    remainingInput: (match[2] ?? "").trim(),
  };
};

export const createMcpPlugin = (options: {
  readonly servers: Readonly<Record<string, McpServerConfig>>;
  readonly onServers?: readonly string[];
  readonly prepareServer?: (
    serverName: string,
    config: McpServerConfig,
  ) => Promise<PreparedMcpServer>;
  readonly getOnUnauthorized?: (
    serverName: string,
    config: McpServerConfig,
  ) => (() => Promise<Readonly<Record<string, string>> | null>) | undefined;
  readonly onActivate?: (serverName: string) => Promise<void> | void;
}): IshaiPlugin => ({
  id: "@ishai/plugin-mcp",
  version: "0.1.0",
  activate: async ({ services }) => {
    const enabledMap = new Map(
      Object.entries(options.servers).filter(([, cfg]) => cfg.enabled !== false),
    );
    const connectedClients = new Map<string, McpClient>();
    const registeredToolSummaries = new Map<string, readonly string[]>();

    const connectAndRegister = async (serverName: string): Promise<readonly string[]> => {
      const existingSummary = registeredToolSummaries.get(serverName);
      if (existingSummary) return existingSummary;

      const rawCfg = enabledMap.get(serverName);
      if (!rawCfg) {
        throw new Error(`MCP server "${serverName}" is not configured or not enabled.`);
      }

      const prepared = options.prepareServer
        ? await options.prepareServer(serverName, rawCfg)
        : {
            resolvedCfg: rawCfg,
            onUnauthorized: options.getOnUnauthorized?.(serverName, rawCfg),
          };

      const client = await connectMcpServer(serverName, prepared.resolvedCfg, {
        onUnauthorized: prepared.onUnauthorized,
      });
      connectedClients.set(serverName, client);

      const tools = await client.listTools();
      const summaryLines = tools.map((tool) => {
        const fullName = `mcp:${serverName}:${tool.name}`;
        const desc = tool.description ?? `MCP tool ${tool.name} on ${serverName}`;
        services.registry.registerTool({
          name: fullName,
          description: desc,
          category: "exec",
          inputSchema: z.record(z.unknown()),
          execute: async (input) => client.callTool(tool.name, input),
        });
        return `- ${fullName}: ${desc}`;
      });

      registeredToolSummaries.set(serverName, summaryLines);
      return summaryLines;
    };

    // Connect eagerly ONLY for servers explicitly marked 'on'
    const initialOn = (options.onServers ?? []).filter((name) => enabledMap.has(name));
    await initialOn.reduce(
      (chain, name) => chain.then(async () => { await connectAndRegister(name); }),
      Promise.resolve(),
    );

    if (enabledMap.size > 0) {
      services.registry.registerTool({
        name: "mcp_on",
        description:
          "Turn an enabled MCP server ON for the current session (until compaction). Lazily connects to the server, registers its tools, and returns the available tool names.",
        category: "read",
        inputSchema: z.object({
          name: z.string().min(1),
        }),
        execute: async ({ name }) => {
          const lines = await connectAndRegister(name);
          await options.onActivate?.(name);
          return [
            `MCP server "${name}" is now ON for this session (until compaction).`,
            lines.length > 0
              ? `Registered tools:\n${lines.join("\n")}`
              : "No tools were exposed by this server.",
          ].join("\n");
        },
      });
    }

    services.registry.registerPromptVariable("mcp", () =>
      generateMcpPrompt(options.servers, Array.from(connectedClients.keys())),
    );

    return {
      dispose: async () => {
        await Promise.all(Array.from(connectedClients.values()).map((c) => c.close()));
      },
    };
  },
});
