import { z } from "zod";
import type { IshaiPlugin } from "@ishai/core";
import type { SubagentManager } from "./manager.js";
import { SUBAGENT_MESSAGES } from "./messages.js";
import { generateSubagentsPrompt } from "./prompt.js";

export const createSubagentsPlugin = (manager: SubagentManager): IshaiPlugin => ({
  id: "@ishai/subagents",
  version: "0.1.0",
  activate: ({ services }) => {
    services.registry.registerTool({
      name: "subagent_spawn",
      description: SUBAGENT_MESSAGES.spawnDesc,
      category: "orchestrate",
      inputSchema: z.object({
        prompt: z.string().min(1),
        role: z.string().optional(),
        worktree: z.boolean().optional(),
        auto: z.boolean().optional(),
        yolo: z.boolean().optional(),
      }),
      execute: async (input, ctx) => {
        const record = await manager.spawn({
          prompt: input.prompt,
          role: input.role,
          cwd: ctx.cwd,
          parentSessionId: ctx.sessionId ?? null,
          worktree: input.worktree,
          auto: input.auto,
          yolo: input.yolo,
        });
        return JSON.stringify(record, null, 2);
      },
    });

    services.registry.registerTool({
      name: "subagent_status",
      description: SUBAGENT_MESSAGES.statusDesc,
      category: "read",
      inputSchema: z.object({
        id: z.string().optional(),
      }),
      execute: async ({ id }) => {
        if (!id) {
          return JSON.stringify(await manager.list(), null, 2);
        }
        const record = await manager.getStatus(id);
        if (!record) throw new Error(SUBAGENT_MESSAGES.notFound(id));
        return JSON.stringify(record, null, 2);
      },
    });

    services.registry.registerTool({
      name: "subagent_wait",
      description: SUBAGENT_MESSAGES.waitDesc,
      category: "read",
      inputSchema: z.object({
        id: z.string().min(1),
        timeoutMs: z.number().int().positive().optional(),
      }),
      execute: async ({ id, timeoutMs }) => {
        const record = await manager.wait(id, { timeoutMs });
        return JSON.stringify(record, null, 2);
      },
    });

    services.registry.registerTool({
      name: "subagent_steer",
      description: SUBAGENT_MESSAGES.steerDesc,
      category: "orchestrate",
      inputSchema: z.object({
        id: z.string().min(1),
        message: z.string().min(1),
        abort: z.boolean().optional(),
      }),
      execute: async ({ id, message, abort }) => {
        await manager.steer(id, message, { abort });
        return JSON.stringify({ id, steered: true });
      },
    });

    services.registry.registerTool({
      name: "subagent_cleanup",
      description: SUBAGENT_MESSAGES.cleanupDesc,
      category: "orchestrate",
      inputSchema: z.object({
        id: z.string().min(1),
      }),
      execute: async ({ id }) => {
        const record = await manager.cleanup(id);
        return JSON.stringify(record, null, 2);
      },
    });

    services.registry.registerPromptVariable("subagents", () =>
      generateSubagentsPrompt(),
    );
  },
});
