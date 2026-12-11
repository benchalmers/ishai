import { z } from "zod";

export const PendingQuestionSchema = z.object({
  id: z.string(),
  question: z.string(),
  options: z.array(z.string()),
});

export type PendingQuestion = z.infer<typeof PendingQuestionSchema>;

export const SessionMetaSchema = z.object({
  sessionId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  headSubId: z.string().nullable(),
  enabledSkills: z.array(z.string()).default([]),
  disabledSkills: z.array(z.string()).default([]),
  onSkills: z.array(z.string()).default([]),
  onMcpServers: z.array(z.string()).default([]),
  pendingQuestion: PendingQuestionSchema.nullable().default(null),
});

export type SessionMeta = z.infer<typeof SessionMetaSchema>;

export const ToolCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  args: z.record(z.unknown()),
});

export const ToolResultSchema = z.object({
  id: z.string(),
  name: z.string(),
  output: z.string(),
  isError: z.boolean(),
});

export const TokenUsageSchema = z.object({
  promptTokens: z.number().int().nonnegative(),
  completionTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
});

export const SessionNodeSchema = z.object({
  subId: z.string(),
  parentSubId: z.string().nullable(),
  userInput: z.string(),
  assistantText: z.string(),
  toolCalls: z.array(ToolCallSchema).default([]),
  toolResults: z.array(ToolResultSchema).default([]),
  usage: TokenUsageSchema.optional(),
  isCompactionSummary: z.boolean().optional(),
  timestamp: z.string(),
});

export type SessionNode = z.infer<typeof SessionNodeSchema>;

export const LastSessionPointerSchema = z.object({
  sessionId: z.string(),
  subId: z.string().nullable(),
  updatedAt: z.string(),
});

export type LastSessionPointer = z.infer<typeof LastSessionPointerSchema>;

export interface SessionStore {
  readonly stateDir: string;
}
