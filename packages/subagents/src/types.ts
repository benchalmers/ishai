import { z } from "zod";

export const WorktreeInfoSchema = z.object({
  repoRoot: z.string(),
  path: z.string(),
  branch: z.string(),
});

export type WorktreeInfo = z.infer<typeof WorktreeInfoSchema>;

export const SubagentStatusSchema = z.enum(["running", "completed", "failed", "stopped"]);

export type SubagentStatus = z.infer<typeof SubagentStatusSchema>;

export const SubagentRecordSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  parentSessionId: z.string().nullable().default(null),
  role: z.string().default("worker"),
  prompt: z.string(),
  cwd: z.string(),
  status: SubagentStatusSchema,
  pid: z.number().int().nullable().default(null),
  exitCode: z.number().int().nullable().default(null),
  stdoutPath: z.string(),
  stderrPath: z.string(),
  resultText: z.string().nullable().default(null),
  worktree: WorktreeInfoSchema.optional(),
  createdAt: z.string(),
  finishedAt: z.string().nullable().default(null),
});

export type SubagentRecord = z.infer<typeof SubagentRecordSchema>;
