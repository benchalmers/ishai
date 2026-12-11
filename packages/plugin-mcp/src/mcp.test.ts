import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createIshaiKernel } from "@ishai/core";
import {
  connectMcpServer,
  createMcpPlugin,
  generateMcpPrompt,
  generatePkcePair,
  parseLeadingMcpCommand,
  parseSseJsonRpc,
  refreshOAuthToken,
  resolveMcpHeaders,
  runOAuthLoginFlow,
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

  it("connects lazily via mcp_on (enabled by default, off until turned on) and registers tools via plugish", async () => {
    const httpServer = await startMockHttpMcpServer("sse");
    try {
      const activated: string[] = [];
      const kernel = createIshaiKernel({ cwd: process.cwd() });
      kernel.register(
        createMcpPlugin({
          servers: {
            remote: {
              transport: "http",
              url: httpServer.url,
              description: "Mock remote server",
              enabled: true,
            },
          },
          onActivate: (name) => {
            activated.push(name);
          },
        }),
      );

      await kernel.start();
      // Enabled but not 'on' -> remote tools not registered yet, mcp_on IS registered
      expect(kernel.registry.getTool("mcp:remote:echo")).toBeUndefined();
      const mcpOn = kernel.registry.getTool("mcp_on");
      expect(mcpOn).toBeDefined();

      // Prompt variable lists enabled server header
      const promptVars = kernel.registry.listPromptVariables();
      const mcpPrompt = await promptVars.mcp?.({ cwd: process.cwd() });
      expect(mcpPrompt).toContain("remote");
      expect(mcpPrompt).toContain("Mock remote server");

      // Calling mcp_on connects lazily and registers mcp:remote:echo
      const onOut = await mcpOn!.execute({ name: "remote" }, { cwd: process.cwd() });
      expect(onOut).toContain("mcp:remote:echo");
      expect(activated).toEqual(["remote"]);

      const tool = kernel.registry.getTool("mcp:remote:echo");
      expect(tool).toBeDefined();
      const result = await tool!.execute({ msg: "hello" }, { cwd: process.cwd() });
      expect(result).toBe("http-echo:hello");

      // Slash command parser for /mcp:<server> and /<server>
      expect(parseLeadingMcpCommand("/mcp:remote ping it", ["remote"])).toEqual({
        serverName: "remote",
        remainingInput: "ping it",
      });
      expect(parseLeadingMcpCommand("/remote ping it", ["remote"])).toEqual({
        serverName: "remote",
        remainingInput: "ping it",
      });
      expect(parseLeadingMcpCommand("/unknown ping", ["remote"])).toBeNull();
      expect(generateMcpPrompt({}, [])).toBe("");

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

  it("supports OAuth 2.1 + PKCE discovery, dynamic registration, token exchange, and header secret resolution", async () => {
    const pkce = generatePkcePair();
    expect(pkce.verifier.length).toBeGreaterThan(20);
    expect(pkce.challenge.length).toBeGreaterThan(20);

    const resolvedHeaders = resolveMcpHeaders(
      {
        Authorization: "Bearer secret:mcp:docs:token",
        "X-Api-Key": "env:MY_MCP_KEY",
        "X-Static": "plain",
      },
      {
        env: { MY_MCP_KEY: "env-val" },
        secrets: { "mcp:docs:token": "tok-123" },
      },
    );
    expect(resolvedHeaders).toEqual({
      Authorization: "Bearer tok-123",
      "X-Api-Key": "env-val",
      "X-Static": "plain",
    });

    // Mock OAuth 2.1 Authorization Server with .well-known discovery + dynamic registration + token endpoint
    const oauthServer = createServer((req, res) => {
      const origin = `http://127.0.0.1:${(oauthServer.address() as AddressInfo).port}`;
      if (req.url === "/.well-known/oauth-protected-resource") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ authorization_servers: [origin] }));
        return;
      }
      if (req.url === "/.well-known/oauth-authorization-server") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            authorization_endpoint: `${origin}/authorize`,
            token_endpoint: `${origin}/token`,
            registration_endpoint: `${origin}/register`,
          }),
        );
        return;
      }
      if (req.url === "/register" && req.method === "POST") {
        res.writeHead(201, { "content-type": "application/json" });
        res.end(JSON.stringify({ client_id: "dyn-client-1" }));
        return;
      }
      if (req.url === "/token" && req.method === "POST") {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const params = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
          expect(params.get("code")).toBe("auth-code-xyz");
          expect(params.get("client_id")).toBe("dyn-client-1");
          expect(params.get("code_verifier")).toBeTruthy();
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              access_token: "oauth-access-token-999",
              token_type: "Bearer",
              refresh_token: "oauth-refresh-1",
              expires_in: 3600,
            }),
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => oauthServer.listen(0, "127.0.0.1", resolve));
    const { port } = oauthServer.address() as AddressInfo;

    try {
      const token = await runOAuthLoginFlow({
        serverUrl: `http://127.0.0.1:${port}/mcp`,
        scope: "mcp:read",
        onAuthUrl: async (url) => {
          const parsed = new URL(url);
          const redirectUri = parsed.searchParams.get("redirect_uri")!;
          const state = parsed.searchParams.get("state")!;
          const cbRes = await fetch(
            `${redirectUri}?code=auth-code-xyz&state=${encodeURIComponent(state)}`,
          );
          expect(cbRes.status).toBe(200);
        },
      });

      expect(token.accessToken).toBe("oauth-access-token-999");
      expect(token.refreshToken).toBe("oauth-refresh-1");

      // Error branches: OAuth callback error & state mismatch & explicit endpoints
      await expect(
        runOAuthLoginFlow({
          serverUrl: `http://127.0.0.1:${port}/mcp`,
          authUrl: `http://127.0.0.1:${port}/authorize`,
          tokenUrl: `http://127.0.0.1:${port}/token`,
          clientId: "explicit-client",
          onAuthUrl: async (url) => {
            const redirectUri = new URL(url).searchParams.get("redirect_uri")!;
            await fetch(`${redirectUri}?error=access_denied`);
          },
        }),
      ).rejects.toThrow(/access_denied/);

      await expect(
        runOAuthLoginFlow({
          serverUrl: `http://127.0.0.1:${port}/mcp`,
          authUrl: `http://127.0.0.1:${port}/authorize`,
          tokenUrl: `http://127.0.0.1:${port}/token`,
          onAuthUrl: async (url) => {
            const redirectUri = new URL(url).searchParams.get("redirect_uri")!;
            await fetch(`${redirectUri}?code=abc&state=wrong-state`);
          },
        }),
      ).rejects.toThrow(/Invalid OAuth callback state/);

      expect(resolveMcpHeaders(undefined, { env: {}, secrets: {} })).toBeUndefined();
    } finally {
      await new Promise<void>((resolve) => oauthServer.close(() => resolve()));
    }
  });

  it("automatically refreshes expired OAuth access tokens on HTTP 401 and retries", async () => {
    let refreshCount = 0;
    const srv = createServer((req, res) => {
      if (req.url === "/token" && req.method === "POST") {
        refreshCount += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            access_token: "fresh-token",
            token_type: "Bearer",
            refresh_token: "rotated-refresh-token",
            expires_in: 3600,
          }),
        );
        return;
      }

      if (req.headers.authorization !== "Bearer fresh-token") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_token", error_description: "Invalid access token" }));
        return;
      }

      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          id?: number;
          method: string;
        };
        if (body.id === undefined) {
          res.writeHead(202);
          res.end();
          return;
        }
        const result =
          body.method === "initialize"
            ? { protocolVersion: "2025-03-26", capabilities: {} }
            : { tools: [{ name: "secure_tool", description: "Needs fresh token" }] };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
      });
    });

    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const { port } = srv.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      const client = await connectMcpServer(
        "authed",
        {
          transport: "http",
          url: `${base}/mcp`,
          headers: { Authorization: "Bearer expired-token" },
          enabled: true,
        },
        {
          onUnauthorized: async () => {
            const refreshed = await refreshOAuthToken({
              tokenEndpoint: `${base}/token`,
              refreshToken: "old-refresh-token",
              clientId: "ishai-client",
            });
            expect(refreshed.refreshToken).toBe("rotated-refresh-token");
            return { Authorization: `Bearer ${refreshed.accessToken}` };
          },
        },
      );

      const tools = await client.listTools();
      expect(tools[0]?.name).toBe("secure_tool");
      expect(refreshCount).toBe(1);
      await client.close();

      await expect(
        refreshOAuthToken({
          tokenEndpoint: `${base}/not-found`,
          refreshToken: "bad",
          clientId: "cid",
        }),
      ).rejects.toThrow(/OAuth token refresh failed/);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
