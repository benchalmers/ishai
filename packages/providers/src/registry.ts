import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { streamText, tool as aiTool, type CoreMessage, type LanguageModelV1 } from "ai";
import type { ProviderConfig, ProviderType } from "@cliai/config";
import type { ChatMessage, LlmInvokeFn, ToolCallRecord, ToolDefinition } from "@cliai/core";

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
    return { role: "user", content: msg.content };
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

export const createLlmInvoker = (model: LanguageModelV1): LlmInvokeFn =>
  async ({ systemPrompt, messages, tools, signal, onTextDelta }) => {
    let streamError: unknown;
    const result = streamText({
      model,
      system: systemPrompt,
      messages: toCoreMessages(messages),
      tools: tools.length > 0 ? toAiTools(tools) : undefined,
      abortSignal: signal,
      maxRetries: 0,
      onError: ({ error }) => {
        streamError = error;
      },
    });

    const textChunks: string[] = [];
    const toolCalls: ToolCallRecord[] = [];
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
      }
    }

    if (streamError !== undefined) {
      throw toError(streamError);
    }

    return {
      text: textChunks.join(""),
      toolCalls,
    };
  };

export const streamCatCompletion = async (params: {
  readonly model: LanguageModelV1;
  readonly prompt: string;
  readonly system?: string;
  readonly signal?: AbortSignal;
  readonly onTextDelta: (delta: string) => void;
}): Promise<string> => {
  let streamError: unknown;
  const result = streamText({
    model: params.model,
    system: params.system,
    prompt: params.prompt,
    abortSignal: params.signal,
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
};
