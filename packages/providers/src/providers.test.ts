import { describe, expect, it } from "vitest";
import { MockLanguageModelV1, simulateReadableStream } from "ai/test";
import { z } from "zod";
import {
  createLlmInvoker,
  createProviderRegistry,
  isTransientLlmError,
  resolveProviderAndModel,
  streamCatCompletion,
} from "./index.js";

describe("@ishai/providers", () => {
  it("resolves provider and model from CLI overrides, config defaults, or provider defaults", () => {
    const config = {
      defaultProvider: "bifrost",
      defaultModel: "gpt-4o-mini",
      providers: {
        bifrost: {
          type: "openai-compat" as const,
          baseUrl: "https://gw.foundering.biz/v1",
          apiKey: "env:BIFROST_KEY",
          defaultModel: "gpt-4o",
        },
        claude: {
          type: "anthropic" as const,
          apiKey: "env:ANTHROPIC_KEY",
          defaultModel: "claude-3-7-sonnet",
        },
      },
    };

    const defaultChoice = resolveProviderAndModel(config, {});
    expect(defaultChoice.providerName).toBe("bifrost");
    expect(defaultChoice.modelId).toBe("gpt-4o-mini");

    const explicitProvider = resolveProviderAndModel(config, {
      provider: "claude",
    });
    expect(explicitProvider.providerName).toBe("claude");
    expect(explicitProvider.modelId).toBe("claude-3-7-sonnet");

    const explicitBoth = resolveProviderAndModel(config, {
      provider: "claude",
      model: "claude-opus-4",
    });
    expect(explicitBoth.modelId).toBe("claude-opus-4");
  });

  it("creates language models for openai-compat, openai, anthropic, and google", () => {
    const registry = createProviderRegistry();
    const compatModel = registry.createModel(
      {
        type: "openai-compat",
        baseUrl: "https://gw.foundering.biz/v1",
      },
      "gpt-4o",
      "test-key",
    );
    expect(compatModel).toBeDefined();

    const anthropicModel = registry.createModel(
      { type: "anthropic" },
      "claude-3-7-sonnet",
      "test-key",
    );
    expect(anthropicModel).toBeDefined();

    const googleModel = registry.createModel(
      { type: "google" },
      "gemini-2.5-flash",
      "test-key",
    );
    expect(googleModel).toBeDefined();

    const openaiModel = registry.createModel(
      { type: "openai" },
      "gpt-4o",
      "test-key",
    );
    expect(openaiModel).toBeDefined();

    // Custom adapter registration
    registry.registerAdapter("custom", () => openaiModel);
    expect(
      registry.createModel({ type: "custom" as never }, "m1"),
    ).toBe(openaiModel);

    // Error branches
    expect(() =>
      resolveProviderAndModel({ providers: {} }, {}),
    ).toThrow(/No provider specified/);
    expect(() =>
      resolveProviderAndModel({ defaultProvider: "missing", providers: {} }, {}),
    ).toThrow(/not configured/);
    expect(() =>
      resolveProviderAndModel(
        { defaultProvider: "p", providers: { p: { type: "openai" } } },
        {},
      ),
    ).toThrow(/No model specified/);
  });

  it("streams text and tool calls via createLlmInvoker and streamCatCompletion", async () => {
    const mockModel = new MockLanguageModelV1({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "text-delta", textDelta: "Hello " },
            { type: "text-delta", textDelta: "world!" },
            {
              type: "tool-call",
              toolCallType: "function",
              toolCallId: "tc-1",
              toolName: "read",
              args: JSON.stringify({ path: "a.txt" }),
            },
            {
              type: "finish",
              finishReason: "tool-calls",
              usage: { promptTokens: 5, completionTokens: 5 },
            },
          ],
        }),
        rawCall: { rawPrompt: null, rawSettings: {} },
      }),
    });

    const deltas: string[] = [];
    const invoke = createLlmInvoker(mockModel);
    const turn = await invoke({
      systemPrompt: "sys",
      messages: [
        { role: "system", content: "extra" },
        { role: "user", content: "hi" },
        { role: "assistant", content: "ok" },
        { role: "tool", toolCallId: "tc-0", toolName: "read", content: "file" },
      ],
      tools: [
        {
          name: "read",
          description: "read file",
          category: "read",
          inputSchema: z.object({ path: z.string() }),
          execute: async () => "ok",
        },
      ],
      onTextDelta: (d) => deltas.push(d),
    });

    expect(turn.text).toBe("Hello world!");
    expect(deltas).toEqual(["Hello ", "world!"]);
    expect(turn.toolCalls).toHaveLength(1);
    expect(turn.toolCalls[0]?.name).toBe("read");

    const catModel = new MockLanguageModelV1({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "text-delta", textDelta: "Hello " },
            { type: "text-delta", textDelta: "world!" },
            {
              type: "finish",
              finishReason: "stop",
              usage: { promptTokens: 5, completionTokens: 5 },
            },
          ],
        }),
        rawCall: { rawPrompt: null, rawSettings: {} },
      }),
    });

    const catDeltas: string[] = [];
    const catOut = await streamCatCompletion({
      model: catModel,
      prompt: "say hi",
      onTextDelta: (d) => catDeltas.push(d),
    });
    expect(catOut).toBe("Hello world!");
    expect(catDeltas.join("")).toBe("Hello world!");
  });

  it("rejects immediately with the error when the LLM stream fails (e.g. missing API key)", async () => {
    const failingModel = new MockLanguageModelV1({
      doStream: async () => {
        throw new Error("Missing API key (401 Unauthorized)");
      },
    });

    const invoke = createLlmInvoker(failingModel);
    await expect(
      invoke({
        systemPrompt: "sys",
        messages: [{ role: "user", content: "hi" }],
        tools: [],
        onTextDelta: () => undefined,
      }),
    ).rejects.toThrow(/Missing API key/);

    await expect(
      streamCatCompletion({
        model: failingModel,
        prompt: "hi",
        onTextDelta: () => undefined,
      }),
    ).rejects.toThrow(/Missing API key/);
  });

  it("retries transient 429/503 errors when configured, reports token usage, and supports attachments", async () => {
    expect(isTransientLlmError({ statusCode: 429 })).toBe(true);
    expect(isTransientLlmError({ statusCode: 503 })).toBe(true);
    expect(isTransientLlmError({ statusCode: 401 })).toBe(false);
    expect(isTransientLlmError(new Error("429 rate limit exceeded"))).toBe(true);
    expect(isTransientLlmError(new Error("API key missing"))).toBe(false);

    let attempts = 0;
    const flakyModel = new MockLanguageModelV1({
      doStream: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw Object.assign(new Error("429 rate limit"), { statusCode: 429 });
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: "text-delta", textDelta: "recovered" },
              {
                type: "finish",
                finishReason: "stop",
                usage: { promptTokens: 12, completionTokens: 8 },
              },
            ],
          }),
          rawCall: { rawPrompt: null, rawSettings: {} },
        };
      },
    });

    const invoke = createLlmInvoker(flakyModel, {
      retries: 2,
      retryBaseDelayMs: 5,
      timeoutMs: 5000,
    });
    const res = await invoke({
      systemPrompt: "sys",
      messages: [
        {
          role: "user",
          content: "describe",
          attachments: [
            { path: "note.txt", mimeType: "text/plain", kind: "text", data: "hello" },
            { path: "img.png", mimeType: "image/png", kind: "image", data: new Uint8Array([1, 2]) },
            { path: "doc.pdf", mimeType: "application/pdf", kind: "file", data: new Uint8Array([3, 4]) },
          ],
        },
      ],
      tools: [],
      onTextDelta: () => undefined,
    });

    expect(attempts).toBe(2);
    expect(res.text).toBe("recovered");
    expect(res.usage).toEqual({ promptTokens: 12, completionTokens: 8, totalTokens: 20 });
  });
});
