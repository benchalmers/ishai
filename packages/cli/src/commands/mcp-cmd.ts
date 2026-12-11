import type { Command } from "commander";
import { spawn } from "node:child_process";
import {
  createConfigArea,
  loadConfig,
  saveConfig,
  saveSecret,
  type McpServerConfig,
} from "@ishai/config";
import {
  connectMcpServer,
  runOAuthLoginFlow,
} from "@ishai/plugin-mcp";
import { createSessionStore, setSessionMcpOn } from "@ishai/session";
import { readStreamToString } from "../io.js";
import {
  clearMcpOAuthSecrets,
  prepareMcpConnection,
  saveMcpOAuthMeta,
} from "../mcp-auth.js";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

const openBrowserUrl = (url: string): void => {
  const cmd =
    process.platform === "win32"
      ? "cmd"
      : process.platform === "darwin"
        ? "open"
        : "xdg-open";
  const args =
    process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(cmd, args, { stdio: "ignore", detached: true });
  child.unref();
};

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
    .option("--description <text>", "Short description shown in the {{mcp}} prompt")
    .action(
      async (
        name: string,
        opts: { readonly stdio?: string; readonly http?: string; readonly description?: string },
      ) => {
        const area = await openArea();
        const config = await loadConfig(area);

        let entry: McpServerConfig;
        if (opts.stdio) {
          const parsed = parseCommandString(opts.stdio);
          entry = {
            transport: "stdio",
            command: parsed.command,
            args: parsed.args,
            ...(opts.description ? { description: opts.description } : {}),
            enabled: true,
          };
        } else if (opts.http) {
          entry = {
            transport: "http",
            url: opts.http,
            ...(opts.description ? { description: opts.description } : {}),
            enabled: true,
          };
        } else {
          throw new Error("Specify either --stdio <command> or --http <url>.");
        }

        await saveConfig(area, {
          ...config,
          mcp: {
            ...config.mcp,
            servers: {
              ...config.mcp.servers,
              [name]: entry,
            },
          },
        });
      },
    );

  cmd
    .command("remove <name>")
    .description("Remove an MCP server from config")
    .action(async (name: string) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const nextServers = Object.fromEntries(
        Object.entries(config.mcp.servers).filter(([k]) => k !== name),
      );
      await saveConfig(area, {
        ...config,
        mcp: {
          ...config.mcp,
          servers: nextServers,
          on: config.mcp.on.filter((s) => s !== name),
        },
      });
    });

  const toggleMcpEnabled = async (name: string, enabled: boolean): Promise<void> => {
    const area = await openArea();
    const config = await loadConfig(area);
    const existing = config.mcp.servers[name];
    if (!existing) {
      throw new Error(`MCP server "${name}" not found.`);
    }
    await saveConfig(area, {
      ...config,
      mcp: {
        ...config.mcp,
        servers: {
          ...config.mcp.servers,
          [name]: { ...existing, enabled },
        },
      },
    });
  };

  const toggleMcpOn = async (
    name: string,
    sessionId: string | undefined,
    isOn: boolean,
  ): Promise<void> => {
    const area = await openArea();
    if (sessionId) {
      const store = createSessionStore(area.stateDir);
      await setSessionMcpOn(store, sessionId, name, isOn);
      return;
    }
    const config = await loadConfig(area);
    const onList = isOn
      ? Array.from(new Set([...config.mcp.on, name]))
      : config.mcp.on.filter((s) => s !== name);
    await saveConfig(area, {
      ...config,
      mcp: { ...config.mcp, on: onList },
    });
  };

  cmd
    .command("enable <name>")
    .description("Enable an MCP server (discoverable in {{mcp}} prompt, lazy until turned on)")
    .action(async (name: string) => toggleMcpEnabled(name, true));

  cmd
    .command("disable <name>")
    .description("Disable an MCP server (excluded from discovery and prompt)")
    .action(async (name: string) => toggleMcpEnabled(name, false));

  cmd
    .command("on <name> [session]")
    .description("Turn an MCP server ON (connect and load tools) globally or for a session")
    .action(async (name: string, session?: string) => toggleMcpOn(name, session, true));

  cmd
    .command("off <name> [session]")
    .description("Turn an MCP server OFF (back to lazy header-only) globally or for a session")
    .action(async (name: string, session?: string) => toggleMcpOn(name, session, false));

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
          const { resolvedCfg, onUnauthorized } = await prepareMcpConnection({
            area,
            serverName: name,
            cfg,
            env: deps.env,
          });
          const client = await connectMcpServer(name, resolvedCfg, { onUnauthorized });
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

      const { resolvedCfg, onUnauthorized } = await prepareMcpConnection({
        area,
        serverName,
        cfg,
        env: deps.env,
      });

      const parsedArgs = JSON.parse(opts.args) as Record<string, unknown>;
      const client = await connectMcpServer(serverName, resolvedCfg, { onUnauthorized });
      try {
        const output = await client.callTool(toolName, parsedArgs);
        deps.stdout.write(`${output}\n`);
      } finally {
        await client.close();
      }
    });

  cmd
    .command("login <name>")
    .description("Authenticate to a remote HTTP MCP server via OAuth 2.1 (PKCE) or --token")
    .option("--token <token>", "Store a static Bearer/API token instead of running browser OAuth")
    .option("--token-stdin", "Read the static token from stdin")
    .option("--header <name>", "Header name for the token", "Authorization")
    .option("--client-id <id>", "OAuth client ID (defaults to dynamic registration)")
    .option("--scope <scope>", "Optional OAuth scope")
    .option("--auth-url <url>", "Explicit OAuth authorization endpoint")
    .option("--token-url <url>", "Explicit OAuth token endpoint")
    .option("--no-open", "Print the OAuth URL without opening the system browser")
    .action(
      async (
        name: string,
        opts: {
          readonly token?: string;
          readonly tokenStdin?: boolean;
          readonly header: string;
          readonly clientId?: string;
          readonly scope?: string;
          readonly authUrl?: string;
          readonly tokenUrl?: string;
          readonly open?: boolean;
        },
      ) => {
        const area = await openArea();
        const config = await loadConfig(area);
        const cfg = config.mcp.servers[name];
        if (!cfg) throw new Error(`MCP server "${name}" is not configured.`);
        if (cfg.transport !== "http") {
          throw new Error(`MCP server "${name}" uses stdio transport and does not support HTTP login.`);
        }

        const secretKey = `mcp:${name}:token`;
        let accessToken = opts.token;
        if (!accessToken && opts.tokenStdin) {
          accessToken = (await readStreamToString(deps.stdin)).trim();
        }

        if (!accessToken) {
          const oauthResult = await runOAuthLoginFlow({
            serverUrl: cfg.url,
            clientId: opts.clientId,
            scope: opts.scope,
            authUrl: opts.authUrl,
            tokenUrl: opts.tokenUrl,
            onAuthUrl: (url) => {
              deps.stderr.write(`Open this URL in your browser to log in to MCP server "${name}":\n${url}\n`);
              if (opts.open !== false && deps.isTTY) {
                openBrowserUrl(url);
              }
            },
          });
          accessToken = oauthResult.accessToken;
          if (oauthResult.refreshToken) {
            await saveSecret(area, `mcp:${name}:refresh_token`, oauthResult.refreshToken);
          }
          await saveMcpOAuthMeta(area, name, {
            tokenEndpoint: oauthResult.tokenEndpoint,
            clientId: oauthResult.clientId,
            expiresAt: oauthResult.expiresIn
              ? Date.now() + oauthResult.expiresIn * 1000
              : undefined,
          });
        }

        await saveSecret(area, secretKey, accessToken);
        const headerVal =
          opts.header.toLowerCase() === "authorization"
            ? `Bearer secret:${secretKey}`
            : `secret:${secretKey}`;

        await saveConfig(area, {
          ...config,
          mcp: {
            ...config.mcp,
            servers: {
              ...config.mcp.servers,
              [name]: {
                ...cfg,
                headers: {
                  ...cfg.headers,
                  [opts.header]: headerVal,
                },
              },
            },
          },
        });

        if (getGlobals().json) {
          deps.stdout.write(`${JSON.stringify({ server: name, authenticated: true, header: opts.header }, null, 2)}\n`);
        } else {
          deps.stdout.write(`Logged in to MCP server "${name}" (token stored securely in secrets.json).\n`);
        }
      },
    );

  cmd
    .command("logout <name>")
    .description("Remove stored credentials for a remote HTTP MCP server")
    .action(async (name: string) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const cfg = config.mcp.servers[name];
      if (!cfg) throw new Error(`MCP server "${name}" is not configured.`);

      await clearMcpOAuthSecrets(area, name);

      if (cfg.transport === "http" && cfg.headers) {
        const nextHeaders = Object.fromEntries(
          Object.entries(cfg.headers).filter(
            ([, val]) => !val.includes(`secret:mcp:${name}:token`),
          ),
        );
        await saveConfig(area, {
          ...config,
          mcp: {
            ...config.mcp,
            servers: {
              ...config.mcp.servers,
              [name]: { ...cfg, headers: nextHeaders },
            },
          },
        });
      }

      if (getGlobals().json) {
        deps.stdout.write(`${JSON.stringify({ server: name, authenticated: false }, null, 2)}\n`);
      } else {
        deps.stdout.write(`Logged out of MCP server "${name}".\n`);
      }
    });
};
