import type { JsonRpcResponse, McpClient, McpToolInfo } from "./types.js";
import { extractMcpToolOutput } from "./types.js";

export interface HttpMcpOptions {
  readonly serverName: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly onUnauthorized?: () => Promise<Readonly<Record<string, string>> | null>;
}

export const parseSseJsonRpc = (body: string): JsonRpcResponse => {
  const dataLines = body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
    .filter((line) => line.length > 0 && line !== "[DONE]");

  const last = dataLines[dataLines.length - 1];
  if (!last) {
    throw new Error("Empty SSE response from MCP server.");
  }
  return JSON.parse(last) as JsonRpcResponse;
};

export const createHttpMcpClient = async (
  options: HttpMcpOptions,
): Promise<McpClient> => {
  let nextId = 1;
  let sessionId: string | null = null;
  let activeHeaders: Readonly<Record<string, string>> | undefined = options.headers;

  const postRpc = async (
    method: string,
    params: unknown,
    isNotification: boolean,
    allowRefresh = true,
  ): Promise<unknown> => {
    const id = isNotification ? undefined : nextId;
    if (!isNotification) nextId += 1;

    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...activeHeaders,
    };
    if (sessionId) {
      headers["mcp-session-id"] = sessionId;
    }

    const res = await fetch(options.url, {
      method: "POST",
      headers,
      body: JSON.stringify(
        isNotification
          ? { jsonrpc: "2.0", method, params }
          : { jsonrpc: "2.0", id, method, params },
      ),
    });

    const returnedSession = res.headers.get("mcp-session-id");
    if (returnedSession) sessionId = returnedSession;

    if (res.status === 401 && allowRefresh && options.onUnauthorized) {
      const refreshedHeaders = await options.onUnauthorized();
      if (refreshedHeaders) {
        activeHeaders = refreshedHeaders;
        return postRpc(method, params, isNotification, false);
      }
    }

    if (!res.ok) {
      throw new Error(`HTTP MCP error ${res.status}: ${await res.text()}`);
    }
    if (isNotification || res.status === 202) return undefined;

    const contentType = res.headers.get("content-type") ?? "";
    const text = await res.text();
    const parsed = contentType.includes("text/event-stream")
      ? parseSseJsonRpc(text)
      : (JSON.parse(text) as JsonRpcResponse);

    if (parsed.error) {
      throw new Error(`MCP error (${parsed.error.code}): ${parsed.error.message}`);
    }
    return parsed.result;
  };

  await postRpc(
    "initialize",
    {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "ishai", version: "0.1.0" },
    },
    false,
  );
  await postRpc("notifications/initialized", {}, true);

  return {
    serverName: options.serverName,
    listTools: async () => {
      const result = (await postRpc("tools/list", {}, false)) as {
        readonly tools?: readonly McpToolInfo[];
      };
      return result?.tools ?? [];
    },
    callTool: async (toolName, args) => {
      const result = await postRpc(
        "tools/call",
        { name: toolName, arguments: args },
        false,
      );
      return extractMcpToolOutput(result);
    },
    close: async () => undefined,
  };
};
