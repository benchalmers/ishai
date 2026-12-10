export interface McpToolInfo {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: Readonly<Record<string, unknown>>;
}

export interface McpClient {
  readonly serverName: string;
  readonly listTools: () => Promise<readonly McpToolInfo[]>;
  readonly callTool: (
    toolName: string,
    args: Readonly<Record<string, unknown>>,
  ) => Promise<string>;
  readonly close: () => Promise<void>;
}

export interface JsonRpcResponse {
  readonly jsonrpc: "2.0";
  readonly id?: number;
  readonly result?: unknown;
  readonly error?: {
    readonly code: number;
    readonly message: string;
  };
}

export const extractMcpToolOutput = (result: unknown): string => {
  if (typeof result === "string") return result;
  if (result && typeof result === "object" && "content" in result) {
    const content = (result as { readonly content?: unknown }).content;
    if (Array.isArray(content)) {
      return content
        .map((item) => {
          if (item && typeof item === "object" && "text" in item) {
            return String((item as { readonly text: unknown }).text);
          }
          return JSON.stringify(item);
        })
        .join("\n");
    }
  }
  return JSON.stringify(result);
};
