import { z } from "zod";
import type { IshaiPlugin, ToolDefinition } from "@ishai/core";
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
): IshaiPlugin => ({
  id: "@ishai/codemode",
  version: "0.1.0",
  activate: ({ services }) => {
    services.registry.registerTool({
      name: "codemode",
      description: CODEMODE_MESSAGES.toolDescription,
      category: "orchestrate",
      inputSchema: z.object({
        code: z.string().min(1),
        timeoutMs: z.number().int().positive().optional(),
      }),
      execute: async ({ code, timeoutMs }, ctx) => {
        const result = await executeCodemode({
          code,
          tools: services.registry.listTools(),
          cwd: ctx.cwd,
          sessionId: ctx.sessionId,
          configDir: ctx.configDir,
          timeoutMs: timeoutMs ?? options.timeoutMs,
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
