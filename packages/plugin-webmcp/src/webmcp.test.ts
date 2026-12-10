import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createCliaiKernel } from "@cliai/core";
import {
  buildCallToolExpression,
  buildListToolsExpression,
  createWebMcpClient,
  createWebMcpPlugin,
  discoverCdpTargets,
} from "./index.js";

describe("@cliai/plugin-webmcp", () => {
  it("discovers open page targets from a Chrome DevTools Protocol /json/list endpoint", async () => {
    const server = createServer((req, res) => {
      if (req.url === "/json/list" || req.url === "/json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              id: "page-1",
              type: "page",
              title: "Example App",
              url: "https://app.example.com",
              webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/page-1",
            },
            {
              id: "worker-1",
              type: "service_worker",
              title: "sw",
              url: "https://app.example.com/sw.js",
            },
          ]),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const targets = await discoverCdpTargets(`http://127.0.0.1:${port}`);
      expect(targets).toHaveLength(1);
      expect(targets[0]?.title).toBe("Example App");
      expect(targets[0]?.webSocketDebuggerUrl).toContain("page-1");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("discovers and invokes WebMCP tools via CDP evaluate and registers them on plugish", async () => {
    const client = createWebMcpClient({
      cdpUrl: "http://127.0.0.1:9222",
      evaluate: async (expression) => {
        if (expression.includes("modelContext") && expression.includes("list")) {
          return [
            {
              name: "search_products",
              description: "Search products in the live store page",
              inputSchema: { type: "object", properties: { q: { type: "string" } } },
            },
          ];
        }
        return { items: ["Widget A", "Widget B"] };
      },
    });

    const tools = await client.listTools();
    expect(tools).toHaveLength(1);
    expect(tools[0]?.name).toBe("search_products");

    const callResult = await client.callTool("search_products", { q: "widget" });
    expect(callResult).toContain("Widget A");

    const kernel = createCliaiKernel({ cwd: process.cwd() });
    kernel.register(createWebMcpPlugin({ client }));
    await kernel.start();

    const registered = kernel.registry.getTool("webmcp:search_products");
    expect(registered).toBeDefined();
    expect(await registered!.execute({ q: "widget" }, { cwd: process.cwd() })).toContain("Widget B");

    await kernel.stop();

    expect(buildListToolsExpression()).toContain("modelContext");
    expect(buildCallToolExpression("search_products", { q: "a" })).toContain("search_products");

    const emptyClient = createWebMcpClient({
      cdpUrl: "http://127.0.0.1:9222",
      evaluate: async () => "plain-string-result",
    });
    expect(await emptyClient.listTools()).toEqual([]);
    expect(await emptyClient.callTool("noop", {})).toBe("plain-string-result");
  });
});
