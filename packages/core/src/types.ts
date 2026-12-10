import type { z } from "zod";

export type MessageRole = "system" | "user" | "assistant" | "tool";

export interface MessageAttachment {
  readonly path: string;
  readonly mimeType: string;
  readonly kind: "image" | "file" | "text";
  readonly data: Uint8Array | string;
}

export interface TokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

export interface ChatMessage {
  readonly role: MessageRole;
  readonly content: string;
  readonly attachments?: readonly MessageAttachment[];
  readonly toolCallId?: string;
  readonly toolName?: string;
}

export interface ToolCallRecord {
  readonly id: string;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

export interface ToolResultRecord {
  readonly id: string;
  readonly name: string;
  readonly output: string;
  readonly isError: boolean;
}

export interface SteeringEntry {
  readonly id: string;
  readonly message: string;
  readonly abort: boolean;
  readonly timestamp: string;
}

export interface QuestionPrompt {
  readonly id?: string;
  readonly question: string;
  readonly options: readonly string[];
}

export interface QuestionAnswer {
  readonly choice: string | null;
  readonly letAgentDecide: boolean;
  readonly customText?: string;
}

export type QuestionUiHandler = (
  prompt: QuestionPrompt,
) => Promise<QuestionAnswer>;

export type ToolCategory = "read" | "write" | "exec" | "orchestrate" | "interactive";

export interface ToolContext {
  readonly cwd: string;
  readonly sessionId?: string;
  readonly configDir?: string;
  readonly signal?: AbortSignal;
}

export interface ToolDefinition<TInput = Record<string, unknown>> {
  readonly name: string;
  readonly description: string;
  readonly category: ToolCategory;
  readonly inputSchema: z.ZodType<TInput>;
  readonly execute: (input: TInput, context: ToolContext) => Promise<string>;
}

export type AgentEvent =
  | { readonly type: "session"; readonly sessionId: string; readonly parentSubId: string | null }
  | { readonly type: "text-delta"; readonly delta: string }
  | { readonly type: "tool-call"; readonly id: string; readonly name: string; readonly args: Readonly<Record<string, unknown>> }
  | { readonly type: "tool-result"; readonly id: string; readonly name: string; readonly output: string; readonly isError: boolean }
  | { readonly type: "steer"; readonly id: string; readonly message: string }
  | { readonly type: "continue"; readonly reason: string; readonly attempt: number }
  | { readonly type: "question"; readonly prompt: QuestionPrompt }
  | { readonly type: "done"; readonly sessionId: string; readonly subId?: string; readonly text: string; readonly usage?: TokenUsage }
  | { readonly type: "error"; readonly message: string };

export interface CompletionCheckResult {
  readonly status: "complete" | "blocked" | "continue";
  readonly reason?: string;
  readonly nextInstruction?: string;
}

export interface LlmTurnResult {
  readonly text: string;
  readonly toolCalls: readonly ToolCallRecord[];
  readonly usage?: TokenUsage;
}

export type LlmInvokeFn = (params: {
  readonly systemPrompt: string;
  readonly messages: readonly ChatMessage[];
  readonly tools: readonly ToolDefinition[];
  readonly signal?: AbortSignal;
  readonly onTextDelta: (delta: string) => void;
}) => Promise<LlmTurnResult>;

export type HookEventName =
  | "beforeTurn"
  | "beforeLlmCall"
  | "afterLlmCall"
  | "beforeToolCall"
  | "afterToolCall"
  | "onSteer"
  | "afterCompletionCheck"
  | "afterTurn";

export type HookHandler = (payload: Readonly<Record<string, unknown>>) => Promise<void> | void;

export type FormatterFn = (event: AgentEvent) => string;

export type PromptVariableResolver = (context: {
  readonly cwd: string;
  readonly sessionId?: string;
}) => Promise<string> | string;

export interface IshaiRegistry {
  readonly registerTool: <TInput>(tool: ToolDefinition<TInput>) => void;
  readonly unregisterTool: (name: string) => void;
  readonly getTool: (name: string) => ToolDefinition | undefined;
  readonly listTools: () => readonly ToolDefinition[];
  readonly registerHook: (event: HookEventName, handler: HookHandler) => void;
  readonly runHooks: (event: HookEventName, payload: Readonly<Record<string, unknown>>) => Promise<void>;
  readonly registerQuestionUi: (handler: QuestionUiHandler) => void;
  readonly getQuestionUi: () => QuestionUiHandler | undefined;
  readonly registerFormatter: (name: string, fn: FormatterFn) => void;
  readonly getFormatter: (name: string) => FormatterFn | undefined;
  readonly registerPromptVariable: (name: string, resolver: PromptVariableResolver) => void;
  readonly listPromptVariables: () => Readonly<Record<string, PromptVariableResolver>>;
  readonly registerCommand: (registrar: (program: unknown) => void) => void;
  readonly listCommandRegistrars: () => readonly ((program: unknown) => void)[];
}

export interface IshaiPluginServices {
  readonly registry: IshaiRegistry;
}

export interface IshaiPlugin {
  readonly id: string;
  readonly version?: string;
  readonly dependencies?: readonly string[];
  readonly activate: (
    context: {
      readonly services: IshaiPluginServices;
      readonly dependencies: Readonly<Record<string, unknown>>;
    },
    options?: Readonly<Record<string, unknown>>,
  ) => Promise<unknown> | unknown;
  readonly deactivate?: (
    context: {
      readonly services: IshaiPluginServices;
      readonly dependencies: Readonly<Record<string, unknown>>;
    },
    options?: Readonly<Record<string, unknown>>,
  ) => Promise<void> | void;
}
