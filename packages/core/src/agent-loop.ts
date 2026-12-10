import { CORE_MESSAGES } from "./messages.js";
import type {
  AgentEvent,
  ChatMessage,
  CliaiRegistry,
  LlmInvokeFn,
  MessageAttachment,
  SteeringEntry,
  TokenUsage,
  ToolCallRecord,
  ToolDefinition,
  ToolResultRecord,
} from "./types.js";

export interface AgentLoopParams {
  readonly sessionId: string;
  readonly parentSubId: string | null;
  readonly systemPrompt: string;
  readonly history: readonly ChatMessage[];
  readonly userInput: string;
  readonly attachments?: readonly MessageAttachment[];
  readonly registry: CliaiRegistry;
  readonly cwd: string;
  readonly configDir?: string;
  readonly maxSteps?: number;
  readonly llm: LlmInvokeFn;
  readonly evaluatePolicy: (
    tool: ToolDefinition,
    args: Readonly<Record<string, unknown>>,
  ) => Promise<"allow" | "deny">;
  readonly consumeSteering: () => Promise<readonly SteeringEntry[]>;
  readonly checkAbort?: () => Promise<boolean>;
  readonly onEvent: (event: AgentEvent) => void;
}

export interface AgentLoopResult {
  readonly finalText: string;
  readonly toolCalls: readonly ToolCallRecord[];
  readonly toolResults: readonly ToolResultRecord[];
  readonly steeringMessages: readonly SteeringEntry[];
  readonly messages: readonly ChatMessage[];
  readonly usage: TokenUsage;
}

const executeSingleTool = async (
  call: ToolCallRecord,
  params: AgentLoopParams,
): Promise<ToolResultRecord> => {
  const tool = params.registry.getTool(call.name);
  if (!tool) {
    return {
      id: call.id,
      name: call.name,
      output: CORE_MESSAGES.toolNotFound(call.name),
      isError: true,
    };
  }

  const decision = await params.evaluatePolicy(tool, call.args);
  if (decision === "deny") {
    return {
      id: call.id,
      name: call.name,
      output: CORE_MESSAGES.toolDenied(call.name),
      isError: true,
    };
  }

  await params.registry.runHooks("beforeToolCall", { call, sessionId: params.sessionId });

  try {
    const parsedArgs = tool.inputSchema.parse(call.args);
    const output = await tool.execute(parsedArgs, {
      cwd: params.cwd,
      sessionId: params.sessionId,
      configDir: params.configDir,
    });
    const record: ToolResultRecord = {
      id: call.id,
      name: call.name,
      output,
      isError: false,
    };
    await params.registry.runHooks("afterToolCall", { call, result: record });
    return record;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const record: ToolResultRecord = {
      id: call.id,
      name: call.name,
      output: CORE_MESSAGES.toolExecutionFailed(call.name, reason),
      isError: true,
    };
    await params.registry.runHooks("afterToolCall", { call, result: record });
    return record;
  }
};

const applySteering = async (
  entries: readonly SteeringEntry[],
  messages: readonly ChatMessage[],
  registry: CliaiRegistry,
  onEvent: (event: AgentEvent) => void,
): Promise<readonly ChatMessage[]> => {
  if (entries.length === 0) return messages;
  const steerMsgs: readonly ChatMessage[] = entries.map((entry) => {
    onEvent({ type: "steer", id: entry.id, message: entry.message });
    return {
      role: "user" as const,
      content: `${CORE_MESSAGES.steeringPrefix}${entry.message}`,
    };
  });
  await registry.runHooks("onSteer", { entries });
  return [...messages, ...steerMsgs];
};

export const runAgentLoop = async (
  params: AgentLoopParams,
): Promise<AgentLoopResult> => {
  const maxSteps = params.maxSteps ?? 20;
  params.onEvent({
    type: "session",
    sessionId: params.sessionId,
    parentSubId: params.parentSubId,
  });

  await params.registry.runHooks("beforeTurn", {
    sessionId: params.sessionId,
    userInput: params.userInput,
  });

  const initialMessages: readonly ChatMessage[] = [
    ...params.history,
    {
      role: "user",
      content: params.userInput,
      ...(params.attachments && params.attachments.length > 0
        ? { attachments: params.attachments }
        : {}),
    },
  ];

  const addUsage = (a: TokenUsage, b?: TokenUsage): TokenUsage => ({
    promptTokens: a.promptTokens + (b?.promptTokens ?? 0),
    completionTokens: a.completionTokens + (b?.completionTokens ?? 0),
    totalTokens: a.totalTokens + (b?.totalTokens ?? 0),
  });

  const runStep = async (
    step: number,
    messages: readonly ChatMessage[],
    allToolCalls: readonly ToolCallRecord[],
    allToolResults: readonly ToolResultRecord[],
    allSteering: readonly SteeringEntry[],
    totalUsage: TokenUsage,
  ): Promise<AgentLoopResult> => {
    if (step > maxSteps) {
      const limitText = CORE_MESSAGES.maxStepsReached(maxSteps);
      params.onEvent({
        type: "done",
        sessionId: params.sessionId,
        text: limitText,
        usage: totalUsage,
      });
      await params.registry.runHooks("afterTurn", {
        sessionId: params.sessionId,
        finalText: limitText,
        usage: totalUsage,
      });
      return {
        finalText: limitText,
        toolCalls: allToolCalls,
        toolResults: allToolResults,
        steeringMessages: allSteering,
        messages,
        usage: totalUsage,
      };
    }

    const preSteer = await params.consumeSteering();
    const messagesWithPreSteer = await applySteering(
      preSteer,
      messages,
      params.registry,
      params.onEvent,
    );
    const updatedSteering = [...allSteering, ...preSteer];

    await params.registry.runHooks("beforeLlmCall", {
      step,
      sessionId: params.sessionId,
    });

    const controller = new AbortController();
    const abortTimer = params.checkAbort
      ? setInterval(() => {
          void params.checkAbort?.().then((shouldAbort) => {
            if (shouldAbort) controller.abort();
          });
        }, 250)
      : undefined;
    abortTimer?.unref?.();

    let turn: {
      readonly text: string;
      readonly toolCalls: readonly ToolCallRecord[];
      readonly usage?: TokenUsage;
    };
    try {
      turn = await params.llm({
        systemPrompt: params.systemPrompt,
        messages: messagesWithPreSteer,
        tools: params.registry.listTools(),
        signal: controller.signal,
        onTextDelta: (delta) => {
          params.onEvent({ type: "text-delta", delta });
        },
      });
    } catch (error) {
      if (controller.signal.aborted) {
        if (abortTimer) clearInterval(abortTimer);
        return runStep(
          step + 1,
          messagesWithPreSteer,
          allToolCalls,
          allToolResults,
          updatedSteering,
          totalUsage,
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      params.onEvent({ type: "error", message });
      throw error;
    } finally {
      if (abortTimer) clearInterval(abortTimer);
    }

    const nextUsage = addUsage(totalUsage, turn.usage);

    await params.registry.runHooks("afterLlmCall", {
      step,
      sessionId: params.sessionId,
      turn,
      usage: nextUsage,
    });

    if (turn.toolCalls.length === 0) {
      const finalMessages: readonly ChatMessage[] = [
        ...messagesWithPreSteer,
        { role: "assistant", content: turn.text },
      ];
      params.onEvent({
        type: "done",
        sessionId: params.sessionId,
        text: turn.text,
        usage: nextUsage,
      });
      await params.registry.runHooks("afterTurn", {
        sessionId: params.sessionId,
        finalText: turn.text,
        usage: nextUsage,
      });
      return {
        finalText: turn.text,
        toolCalls: allToolCalls,
        toolResults: allToolResults,
        steeringMessages: updatedSteering,
        messages: finalMessages,
        usage: nextUsage,
      };
    }

    const stepResults = await turn.toolCalls.reduce<Promise<readonly ToolResultRecord[]>>(
      async (accPromise, call) => {
        const acc = await accPromise;
        params.onEvent({
          type: "tool-call",
          id: call.id,
          name: call.name,
          args: call.args,
        });
        const result = await executeSingleTool(call, params);
        params.onEvent({
          type: "tool-result",
          id: result.id,
          name: result.name,
          output: result.output,
          isError: result.isError,
        });
        return [...acc, result];
      },
      Promise.resolve([]),
    );

    const toolMessages: readonly ChatMessage[] = stepResults.map((res) => ({
      role: "tool" as const,
      toolCallId: res.id,
      toolName: res.name,
      content: res.output,
    }));

    const postSteer = await params.consumeSteering();
    const nextMessages = await applySteering(
      postSteer,
      [
        ...messagesWithPreSteer,
        ...(turn.text ? [{ role: "assistant" as const, content: turn.text }] : []),
        ...toolMessages,
      ],
      params.registry,
      params.onEvent,
    );

    return runStep(
      step + 1,
      nextMessages,
      [...allToolCalls, ...turn.toolCalls],
      [...allToolResults, ...stepResults],
      [...updatedSteering, ...postSteer],
      nextUsage,
    );
  };

  return runStep(1, initialMessages, [], [], [], {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
};
