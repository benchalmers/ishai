export interface CdpTarget {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly url: string;
  readonly webSocketDebuggerUrl?: string;
}

export const discoverCdpTargets = async (
  cdpUrl: string,
): Promise<readonly CdpTarget[]> => {
  const base = cdpUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/json/list`);
  if (!res.ok) {
    throw new Error(`Failed to query CDP endpoint ${base}/json/list (HTTP ${res.status})`);
  }
  const all = (await res.json()) as readonly CdpTarget[];
  return all.filter((target) => target.type === "page" && Boolean(target.webSocketDebuggerUrl));
};

export const evaluateOverCdp = async (
  wsUrl: string,
  expression: string,
): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const requestId = 1;

    ws.addEventListener("open", () => {
      ws.send(
        JSON.stringify({
          id: requestId,
          method: "Runtime.evaluate",
          params: {
            expression,
            awaitPromise: true,
            returnByValue: true,
          },
        }),
      );
    });

    ws.addEventListener("message", (event) => {
      const parsed = JSON.parse(String(event.data)) as {
        readonly id?: number;
        readonly result?: {
          readonly result?: { readonly value?: unknown };
          readonly exceptionDetails?: { readonly text?: string };
        };
      };
      if (parsed.id !== requestId) return;
      ws.close();
      if (parsed.result?.exceptionDetails) {
        reject(new Error(parsed.result.exceptionDetails.text ?? "WebMCP evaluation failed"));
        return;
      }
      resolve(parsed.result?.result?.value);
    });

    ws.addEventListener("error", () => {
      reject(new Error(`CDP WebSocket error connecting to ${wsUrl}`));
    });
  });

export const buildListToolsExpression = (): string =>
  `(async () => {
    const ctx = globalThis.navigator?.modelContext ?? globalThis.document?.modelContext;
    if (!ctx) return [];
    if (typeof ctx.listTools === "function") return await ctx.listTools();
    if (typeof ctx.getTools === "function") return await ctx.getTools();
    if (Array.isArray(ctx.tools)) return ctx.tools;
    return [];
  })()`;

export const buildCallToolExpression = (
  toolName: string,
  args: Readonly<Record<string, unknown>>,
): string =>
  `(async () => {
    const ctx = globalThis.navigator?.modelContext ?? globalThis.document?.modelContext;
    if (!ctx) throw new Error("WebMCP modelContext is not available on this page.");
    const name = ${JSON.stringify(toolName)};
    const input = ${JSON.stringify(args)};
    if (typeof ctx.callTool === "function") return await ctx.callTool(name, input);
    if (typeof ctx.executeTool === "function") return await ctx.executeTool(name, input);
    throw new Error("WebMCP modelContext does not expose callTool/executeTool.");
  })()`;
