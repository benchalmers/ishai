import type { Command } from "commander";
import { createConfigArea, loadConfig, saveConfig, type McpServerConfig } from "@ishai/config";
import { connectMcpServer } from "@ishai/plugin-mcp";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

const parseCommandString = (raw: string): { readonly command: string; readonly args: string[] } => {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  const [command, ...args] = parts;
  if (!command) throw new Error("Empty --stdio command.");
  return { command, args };
};

export const registerMcpCommands = (
  program: Command,
  deps: CliRuntimeDeps,
  getGlobals: () => GlobalCliOptions,
): void => {
  const cmd = program.command("mcp").description("Manage and invoke standard MCP servers");

  const openArea = () =>
    createConfigArea({
      configDir: getGlobals().config,
      homeDir: deps.homeDir,
      env: deps.env,
    });

  cmd
    .command("add <name>")
    .description("Add an MCP server (stdio or Streamable HTTP)")
    .option("--stdio <command>", "Command to launch a stdio MCP server")
    .option("--http <url>", "URL of a Streamable HTTP / SSE MCP server")
    .action(async (name: string, opts: { readonly stdio?: string; readonly http?: string }) => {
      const area = await openArea();
      const config = await loadConfig(area);

      let entry: McpServerConfig;
      if (opts.stdio) {
        const parsed = parseCommandString(opts.stdio);
        entry = {
          transport: "stdio",
          command: parsed.command,
          args: parsed.args,
          enabled: true,
        };
      } else if (opts.http) {
        entry = {
          transport: "http",
          url: opts.http,
          enabled: true,
        };
      } else {
        throw new Error("Specify either --stdio <command> or --http <url>.");
      }

      await saveConfig(area, {
        ...config,
        mcp: {
          servers: {
            ...config.mcp.servers,
            [name]: entry,
          },
        },
      });
    });

  cmd
    .command("remove <name>")
    .description("Remove an MCP server from config")
    .action(async (name: string) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const nextServers = Object.fromEntries(
        Object.entries(config.mcp.servers).filter(([k]) => k !== name),
      );
      await saveConfig(area, { ...config, mcp: { servers: nextServers } });
    });

  cmd
    .command("list")
    .description("List configured MCP servers")
    .option("--json", "Emit JSON output")
    .action(async (opts: { readonly json?: boolean }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      if (opts.json || getGlobals().json) {
        deps.stdout.write(`${JSON.stringify(config.mcp.servers, null, 2)}\n`);
        return;
      }
      const lines = Object.entries(config.mcp.servers).map(([name, s]) =>
        s.transport === "stdio"
          ? `${name} (stdio): ${s.command} ${s.args.join(" ")}`.trim()
          : `${name} (http): ${s.url}`,
      );
      deps.stdout.write(`${lines.join("\n")}\n`);
    });

  cmd
    .command("tools [server]")
    .description("List tools exposed by configured MCP server(s)")
    .option("--json", "Emit JSON output")
    .action(async (serverName: string | undefined, opts: { readonly json?: boolean }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const entries = serverName
        ? [[serverName, config.mcp.servers[serverName]] as const]
        : Object.entries(config.mcp.servers);

      const results = await Promise.all(
        entries.map(async ([name, cfg]) => {
          if (!cfg) throw new Error(`MCP server "${name}" is not configured.`);
          const client = await connectMcpServer(name, cfg);
          try {
            const tools = await client.listTools();
            return { server: name, tools };
          } finally {
            await client.close();
          }
        }),
      );

      if (opts.json || getGlobals().json) {
        deps.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
        return;
      }
      const lines = results.flatMap((r) =>
        r.tools.map((t) => `${r.server}:${t.name}${t.description ? ` — ${t.description}` : ""}`),
      );
      deps.stdout.write(`${lines.join("\n")}\n`);
    });

  cmd
    .command("call <server> <tool>")
    .description("Invoke a tool on a configured MCP server")
    .option("--args <json>", "JSON object of tool arguments", "{}")
    .action(async (serverName: string, toolName: string, opts: { readonly args: string }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const cfg = config.mcp.servers[serverName];
      if (!cfg) throw new Error(`MCP server "${serverName}" is not configured.`);

      const parsedArgs = JSON.parse(opts.args) as Record<string, unknown>;
      const client = await connectMcpServer(serverName, cfg);
      try {
        const output = await client.callTool(toolName, parsedArgs);
        deps.stdout.write(`${output}\n`);
      } finally {
        await client.close();
      }
    });
};
