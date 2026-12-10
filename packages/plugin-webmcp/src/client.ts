import {
  buildCallToolExpression,
  buildListToolsExpression,
  discoverCdpTargets,
  evaluateOverCdp,
} from "./cdp.js";

export interface WebMcpToolInfo {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: Readonly<Record<string, unknown>>;
}

export interface WebMcpClient {
  readonly cdpUrl: string;
  readonly listTools: () => Promise<readonly WebMcpToolInfo[]>;
  readonly callTool: (
    toolName: string,
    args: Readonly<Record<string, unknown>>,
  ) => Promise<string>;
}

export interface CreateWebMcpClientOptions {
  readonly cdpUrl: string;
  readonly targetUrl?: string;
  readonly evaluate?: (expression: string) => Promise<unknown>;
}

export const createWebMcpClient = (
  options: CreateWebMcpClientOptions,
): WebMcpClient => {
  const runExpression = async (expression: string): Promise<unknown> => {
    if (options.evaluate) {
      return options.evaluate(expression);
    }
    const targets = await discoverCdpTargets(options.cdpUrl);
    const chosen = options.targetUrl
      ? targets.find((t) => t.url.includes(options.targetUrl!))
      : targets[0];
    if (!chosen?.webSocketDebuggerUrl) {
      throw new Error(`No inspectable browser page found at ${options.cdpUrl}`);
    }
    return evaluateOverCdp(chosen.webSocketDebuggerUrl, expression);
  };

  return {
    cdpUrl: options.cdpUrl,
    listTools: async () => {
      const raw = await runExpression(buildListToolsExpression());
      if (!Array.isArray(raw)) return [];
      return raw as readonly WebMcpToolInfo[];
    },
    callTool: async (toolName, args) => {
      const result = await runExpression(buildCallToolExpression(toolName, args));
      return typeof result === "string" ? result : JSON.stringify(result);
    },
  };
};
