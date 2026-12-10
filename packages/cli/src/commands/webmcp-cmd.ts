import type { Command } from "commander";
import { createConfigArea, loadConfig, saveConfig } from "@cliai/config";
import { createWebMcpClient, discoverCdpTargets } from "@cliai/plugin-webmcp";
import { startWebUiServer } from "@cliai/plugin-webui";
import { createSessionStore } from "@cliai/session";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

export const registerWebMcpAndUiCommands = (
  program: Command,
  deps: CliRuntimeDeps,
  getGlobals: () => GlobalCliOptions,
): void => {
  const openArea = () =>
    createConfigArea({
      configDir: getGlobals().config,
      homeDir: deps.homeDir,
      env: deps.env,
    });

  const webmcp = program
    .command("webmcp")
    .description("Connect to and invoke WebMCP (webmcp.dev) browser tools");

  webmcp
    .command("connect")
    .description("Configure and optionally inspect the browser CDP endpoint for WebMCP")
    .option("--cdp <url>", "Chrome DevTools Protocol base URL")
    .option("--no-check", "Save CDP URL without probing targets")
    .action(async (opts: { readonly cdp?: string; readonly check?: boolean }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const cdpUrl = opts.cdp ?? config.webmcp.cdpUrl;

      await saveConfig(area, {
        ...config,
        webmcp: { cdpUrl },
      });

      if (opts.check === false) {
        deps.stdout.write(`${cdpUrl}\n`);
        return;
      }

      const targets = await discoverCdpTargets(cdpUrl);
      if (getGlobals().json) {
        deps.stdout.write(`${JSON.stringify({ cdpUrl, targets }, null, 2)}\n`);
        return;
      }
      deps.stdout.write(`Connected to ${cdpUrl} (${targets.length} page targets)\n`);
    });

  webmcp
    .command("tools")
    .description("List WebMCP tools exposed by the active browser page")
    .option("--cdp <url>", "Override CDP URL")
    .option("--json", "Emit JSON output")
    .action(async (opts: { readonly cdp?: string; readonly json?: boolean }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const client = createWebMcpClient({ cdpUrl: opts.cdp ?? config.webmcp.cdpUrl });
      const tools = await client.listTools();

      if (opts.json || getGlobals().json) {
        deps.stdout.write(`${JSON.stringify(tools, null, 2)}\n`);
        return;
      }
      const lines = tools.map((t) => `${t.name}${t.description ? ` — ${t.description}` : ""}`);
      deps.stdout.write(`${lines.join("\n")}\n`);
    });

  webmcp
    .command("call <tool>")
    .description("Invoke a WebMCP tool on the active browser page")
    .option("--args <json>", "JSON object of tool arguments", "{}")
    .option("--cdp <url>", "Override CDP URL")
    .action(async (toolName: string, opts: { readonly args: string; readonly cdp?: string }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const client = createWebMcpClient({ cdpUrl: opts.cdp ?? config.webmcp.cdpUrl });
      const parsedArgs = JSON.parse(opts.args) as Record<string, unknown>;
      const output = await client.callTool(toolName, parsedArgs);
      deps.stdout.write(`${output}\n`);
    });

  const webui = program
    .command("webui")
    .description("Start the optional Web UI for answering questions and browsing sessions");

  webui
    .command("start")
    .description("Launch the local Web UI HTTP server")
    .option("--host <host>", "Host to bind", "127.0.0.1")
    .option("--port <port>", "Port to bind")
    .action(async (opts: { readonly host: string; readonly port?: string }) => {
      const area = await openArea();
      const store = createSessionStore(area.stateDir);
      const server = await startWebUiServer({
        host: opts.host,
        port: opts.port ? Number.parseInt(opts.port, 10) : undefined,
        sessionStore: store,
      });
      deps.stdout.write(`cliai Web UI listening at ${server.url}\n`);
    });
};
