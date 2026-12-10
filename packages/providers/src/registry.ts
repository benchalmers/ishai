import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { streamText, tool as aiTool, type CoreMessage, type LanguageModelV1, type UserContent } from "ai";
import type { ProviderConfig, ProviderType } from "@cliai/config";
import type {
  ChatMessage,
  LlmInvokeFn,
  MessageAttachment,
  TokenUsage,
  ToolCallRecord,
  ToolDefinition,
} from "@cliai/core";

export type ProviderAdapterFactory = (
  config: ProviderConfig,
  modelId: string,
  apiKey?: string,
) => LanguageModelV1;

export interface ProviderSelectionConfig {
  readonly defaultProvider?: string;
  readonly defaultModel?: string;
  readonly providers: Readonly<Record<string, ProviderConfig>>;
}

export interface ResolvedProviderSelection {
  readonly providerName: string;
  readonly providerConfig: ProviderConfig;
  readonly modelId: string;
}

export const resolveProviderAndModel = (
  config: ProviderSelectionConfig,
  overrides: { readonly provider?: string; readonly model?: string },
): ResolvedProviderSelection => {
  const providerName = overrides.provider ?? config.defaultProvider;
  if (!providerName) {
    throw new Error(
      "No provider specified. Pass --provider <name> or set a default with `cliai provider default <name>`.",
    );
  }

  const providerConfig = config.providers[providerName];
  if (!providerConfig) {
    throw new Error(
      `Provider "${providerName}" is not configured. Add it with \`cliai provider add ${providerName}\`.`,
    );
  }

  const modelId =
    overrides.model ??
    (overrides.provider ? providerConfig.defaultModel ?? config.defaultModel : config.defaultModel ?? providerConfig.defaultModel);

  if (!modelId) {
    throw new Error(
      `No model specified for provider "${providerName}". Pass --model <id> or configure a default model.`,
    );
  }

  return { providerName, providerConfig, modelId };
};

const defaultAdapters = (): Map<ProviderType | string, ProviderAdapterFactory> =>
  new Map<ProviderType | string, ProviderAdapterFactory>([
    [
      "openai-compat",
      (config, modelId, apiKey) => {
        const provider = createOpenAICompatible({
          name: "openai-compat",
          baseURL: config.baseUrl ?? "https://api.openai.com/v1",
          apiKey,
          headers: config.headers,
        });
        return provider(modelId);
      },
    ],
    [
      "openai",
      (config, modelId, apiKey) => {
        const provider = createOpenAI({
          baseURL: config.baseUrl,
          apiKey,
          headers: config.headers,
        });
        return provider(modelId);
      },
    ],
    [
      "anthropic",
      (config, modelId, apiKey) => {
        const provider = createAnthropic({
          baseURL: config.baseUrl,
          apiKey,
          headers: config.headers,
        });
        return provider(modelId);
      },
    ],
    [
      "google",
      (config, modelId, apiKey) => {
        const provider = createGoogleGenerativeAI({
          baseURL: config.baseUrl,
          apiKey,
          headers: config.headers,
        });
        return provider(modelId);
      },
    ],
  ]);

export interface ProviderRegistry {
  readonly registerAdapter: (type: string, factory: ProviderAdapterFactory) => void;
  readonly createModel: (
    config: ProviderConfig,
    modelId: string,
    apiKey?: string,
  ) => LanguageModelV1;
}

export const createProviderRegistry = (): ProviderRegistry => {
  const adapters = defaultAdapters();
  return {
    registerAdapter: (type, factory) => {
      adapters.set(type, factory);
    },
    createModel: (config, modelId, apiKey) => {
      const factory = adapters.get(config.type);
      if (!factory) {
        throw new Error(`Unsupported provider type "${config.type}".`);
      }
      return factory(config, modelId, apiKey);
    },
  };
};

const buildUserContent = (
  text: string,
  attachments?: readonly MessageAttachment[],
): UserContent => {
  if (!attachments || attachments.length === 0) return text;
  const parts: Array<
    | { readonly type: "text"; readonly text: string }
    | { readonly type: "image"; readonly image: Uint8Array; readonly mimeType?: string }
    | { readonly type: "file"; readonly data: Uint8Array; readonly mimeType: string }
  > = [{ type: "text", text }];

  attachments.forEach((att) => {
    if (att.kind === "text") {
      parts.push({
        type: "text",
        text: `\n--- Attachment: ${att.path} ---\n${String(att.data)}\n`,
      });
    } else if (att.kind === "image") {
      parts.push({
        type: "image",
        image: typeof att.data === "string" ? Buffer.from(att.data) : att.data,
        mimeType: att.mimeType,
      });
    } else {
      parts.push({
        type: "file",
        data: typeof att.data === "string" ? Buffer.from(att.data) : att.data,
        mimeType: att.mimeType,
      });
    }
  });

  return parts;
};

const toCoreMessages = (messages: readonly ChatMessage[]): CoreMessage[] =>
  messages.map((msg): CoreMessage => {
    if (msg.role === "tool") {
      return {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: msg.toolCallId ?? "unknown",
            toolName: msg.toolName ?? "unknown",
            result: msg.content,
          },
        ],
      };
    }
    if (msg.role === "assistant") {
      return { role: "assistant", content: msg.content };
    }
    if (msg.role === "system") {
      return { role: "system", content: msg.content };
    }
    return { role: "user", content: buildUserContent(msg.content, msg.attachments) };
  });

const toAiTools = (tools: readonly ToolDefinition[]) =>
  Object.fromEntries(
    tools.map((t) => [
      t.name,
      aiTool({
        description: t.description,
        parameters: t.inputSchema,
      }),
    ]),
  );

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error));

export const isTransientLlmError = (error: unknown): boolean => {
  const err = error as { readonly statusCode?: number; readonly message?: string; readonly code?: string };
  if (typeof err?.statusCode === "number") {
    return err.statusCode === 429 || err.statusCode >= 500;
  }
  const msg = (err?.message ?? String(error)).toLowerCase();
  if (
    msg.includes("401") ||
    msg.includes("403") ||
    msg.includes("400") ||
    msg.includes("api key") ||
    msg.includes("unauthorized") ||
    msg.includes("invalid")
  ) {
    return false;
  }
  return (
    msg.includes("429") ||
    msg.includes("rate limit") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("fetch failed")
  );
};

const combineSignals = (
  signal?: AbortSignal,
  timeoutMs?: number,
): AbortSignal | undefined => {
  if (!timeoutMs) return signal;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeoutSignal;
  return AbortSignal.any([signal, timeoutSignal]);
};

const withTransientRetries = async <T>(
  fn: () => Promise<T>,
  retries: number,
  baseDelayMs = 250,
): Promise<T> => {
  const attempt = async (remaining: number, delay: number): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      if (remaining <= 0 || !isTransientLlmError(error)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
      return attempt(remaining - 1, delay * 2);
    }
  };
  return attempt(Math.max(0, retries), baseDelayMs);
};

export interface LlmInvokerOptions {
  readonly retries?: number;
  readonly timeoutMs?: number;
  readonly retryBaseDelayMs?: number;
}

export const createLlmInvoker = (
  model: LanguageModelV1,
  invokerOptions: LlmInvokerOptions = {},
): LlmInvokeFn =>
  async ({ systemPrompt, messages, tools, signal, onTextDelta }) =>
    withTransientRetries(
      async () => {
        let streamError: unknown;
        const result = streamText({
          model,
          system: systemPrompt,
          messages: toCoreMessages(messages),
          tools: tools.length > 0 ? toAiTools(tools) : undefined,
          abortSignal: combineSignals(signal, invokerOptions.timeoutMs),
          maxRetries: 0,
          onError: ({ error }) => {
            streamError = error;
          },
        });

        const textChunks: string[] = [];
        const toolCalls: ToolCallRecord[] = [];
        let usage: TokenUsage | undefined;

        for await (const part of result.fullStream) {
          if (part.type === "error") {
            throw toError(part.error);
          }
          if (part.type === "text-delta") {
            textChunks.push(part.textDelta);
            onTextDelta(part.textDelta);
          } else if (part.type === "tool-call") {
            toolCalls.push({
              id: part.toolCallId,
              name: part.toolName,
              args: (part.args ?? {}) as Readonly<Record<string, unknown>>,
            });
          } else if (part.type === "finish" && part.usage) {
            const promptTokens = Number.isFinite(part.usage.promptTokens) ? part.usage.promptTokens : 0;
            const completionTokens = Number.isFinite(part.usage.completionTokens) ? part.usage.completionTokens : 0;
            usage = {
              promptTokens,
              completionTokens,
              totalTokens: promptTokens + completionTokens,
            };
          }
        }

        if (streamError !== undefined) {
          throw toError(streamError);
        }

        return {
          text: textChunks.join(""),
          toolCalls,
          usage,
        };
      },
      invokerOptions.retries ?? 0,
      invokerOptions.retryBaseDelayMs ?? 250,
    );

export const streamCatCompletion = async (params: {
  readonly model: LanguageModelV1;
  readonly prompt: string;
  readonly attachments?: readonly MessageAttachment[];
  readonly system?: string;
  readonly signal?: AbortSignal;
  readonly retries?: number;
  readonly timeoutMs?: number;
  readonly onTextDelta: (delta: string) => void;
}): Promise<string> =>
  withTransientRetries(async () => {
    let streamError: unknown;
    const result = streamText({
      model: params.model,
      system: params.system,
      messages: [
        { role: "user", content: buildUserContent(params.prompt, params.attachments) },
      ],
      abortSignal: combineSignals(params.signal, params.timeoutMs),
      maxRetries: 0,
      onError: ({ error }) => {
        streamError = error;
      },
    });

    const chunks: string[] = [];
    for await (const part of result.fullStream) {
      if (part.type === "error") {
        throw toError(part.error);
      }
      if (part.type === "text-delta") {
        chunks.push(part.textDelta);
        params.onTextDelta(part.textDelta);
      }
    }

    if (streamError !== undefined) {
      throw toError(streamError);
    }

    return chunks.join("");
  }, params.retries ?? 0);
