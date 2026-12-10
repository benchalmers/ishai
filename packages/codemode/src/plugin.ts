import { z } from "zod";
import type { CliaiPlugin, ToolDefinition } from "@cliai/core";
import { CODEMODE_MESSAGES } from "./messages.js";
import { generateCodemodePrompt } from "./prompt.js";
import { executeCodemode } from "./sandbox.js";

export interface CodemodePluginOptions {
  readonly timeoutMs?: number;
  readonly evaluatePolicy: (
    tool: ToolDefinition,
    args: Readonly<Record<string, unknown>>,
  ) => Promise<"allow" | "deny">;
}

export const createCodemodePlugin = (
  options: CodemodePluginOptions,
): CliaiPlugin => ({
  id: "@cliai/codemode",
  version: "0.1.0",
  activate: ({ services }) => {
    services.registry.registerTool({
      name: "codemode",
      description: CODEMODE_MESSAGES.toolDescription,
      category: "orchestrate",
      inputSchema: z.object({
        code: z.string().min(1),
      }),
      execute: async ({ code }, ctx) => {
        const result = await executeCodemode({
          code,
          tools: services.registry.listTools(),
          cwd: ctx.cwd,
          sessionId: ctx.sessionId,
          configDir: ctx.configDir,
          timeoutMs: options.timeoutMs,
          evaluatePolicy: options.evaluatePolicy,
        });
        return JSON.stringify(result, null, 2);
      },
    });

    services.registry.registerPromptVariable("codemode", () =>
      generateCodemodePrompt(services.registry.listTools()),
    );
  },
});
