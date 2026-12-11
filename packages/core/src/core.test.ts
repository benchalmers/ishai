import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  createIshaiKernel,
  createRegistry,
  parseCompletionCheck,
  runAgentLoop,
  type AgentEvent,
  type IshaiPlugin,
  type LlmTurnResult,
  type ToolDefinition,
} from "./index.js";

describe("@ishai/core kernel & plugish integration", () => {
  it("registers and allows later plugins to override tools and UI handlers", async () => {
    const kernel = createIshaiKernel({ cwd: process.cwd() });

    const baseTool: ToolDefinition = {
      name: "echo",
      description: "base echo",
      category: "read",
      inputSchema: z.object({ text: z.string() }),
      execute: async ({ text }) => `base:${text}`,
    };

    const overrideTool: ToolDefinition = {
      name: "echo",
      description: "override echo",
      category: "read",
      inputSchema: z.object({ text: z.string() }),
      execute: async ({ text }) => `override:${text}`,
    };

    const basePlugin: IshaiPlugin = {
      id: "builtin-base",
      version: "0.1.0",
      activate: ({ services }) => {
        services.registry.registerTool(baseTool);
      },
    };

    const userPlugin: IshaiPlugin = {
      id: "user-override",
      version: "0.1.0",
      dependencies: ["builtin-base"],
      activate: ({ services }) => {
        services.registry.registerTool(overrideTool);
      },
    };

    kernel.register(basePlugin);
    kernel.register(userPlugin);
    await kernel.start();

    const tool = kernel.registry.getTool("echo");
    expect(tool?.description).toBe("override echo");
    expect(await tool?.execute({ text: "hi" }, { cwd: process.cwd() })).toBe(
      "override:hi",
    );

    await kernel.stop();
  });

  it("runs multi-step agent loop with tool calls, lifecycle hooks, and steering injection", async () => {
    const registry = createRegistry();
    const hookOrder: string[] = [];

    registry.registerHook("beforeTurn", () => {
      hookOrder.push("beforeTurn");
    });
    registry.registerHook("afterToolCall", () => {
      hookOrder.push("afterToolCall");
    });
    registry.registerHook("onSteer", () => {
      hookOrder.push("onSteer");
    });
    registry.registerHook("afterTurn", () => {
      hookOrder.push("afterTurn");
    });

    registry.registerTool({
      name: "read",
      description: "Read a file",
      category: "read",
      inputSchema: z.object({ path: z.string() }),
      execute: async ({ path }) => `contents of ${path}`,
    });

    let callIndex = 0;
    const llm = vi.fn(
      async ({
        messages,
        onTextDelta,
      }: {
        messages: readonly { role: string; content: string }[];
        onTextDelta: (delta: string) => void;
      }): Promise<LlmTurnResult> => {
        callIndex += 1;
        if (callIndex === 1) {
          return {
            text: "",
            toolCalls: [{ id: "tc-1", name: "read", args: { path: "a.txt" } }],
          };
        }
        const sawSteer = messages.some((m) => m.content.includes("focus on summary"));
        const reply = sawSteer ? "Steered summary!" : "Normal reply";
        onTextDelta(reply);
        return { text: reply, toolCalls: [] };
      },
    );

    let steerGiven = false;
    const events: AgentEvent[] = [];

    const result = await runAgentLoop({
      sessionId: "sess-1",
      parentSubId: null,
      systemPrompt: "You are helpful.",
      history: [],
      userInput: "Read a.txt",
      registry,
      cwd: process.cwd(),
      llm,
      evaluatePolicy: async () => "allow",
      consumeSteering: async () => {
        if (callIndex === 1 && !steerGiven) {
          steerGiven = true;
          return [{ id: "st-1", message: "focus on summary", abort: false, timestamp: "2026-01-01T00:00:00Z" }];
        }
        return [];
      },
      onEvent: (event) => {
        events.push(event);
      },
    });

    expect(result.finalText).toBe("Steered summary!");
    expect(result.toolResults).toHaveLength(1);
    expect(result.toolResults[0]?.output).toBe("contents of a.txt");
    expect(hookOrder).toEqual(["beforeTurn", "afterToolCall", "onSteer", "afterTurn"]);
    expect(events.some((e) => e.type === "tool-call")).toBe(true);
    expect(events.some((e) => e.type === "steer")).toBe(true);
    expect(events.some((e) => e.type === "text-delta")).toBe(true);
    expect(events.some((e) => e.type === "done")).toBe(true);
  });

  it("blocks tool execution when policy returns deny", async () => {
    const registry = createRegistry();
    const execSpy = vi.fn(async () => "should not run");

    registry.registerTool({
      name: "bash",
      description: "Run shell",
      category: "exec",
      inputSchema: z.object({ command: z.string() }),
      execute: execSpy,
    });

    let step = 0;
    const result = await runAgentLoop({
      sessionId: "sess-2",
      parentSubId: null,
      systemPrompt: "sys",
      history: [],
      userInput: "run rm",
      registry,
      cwd: process.cwd(),
      llm: async ({ onTextDelta }) => {
        step += 1;
        if (step === 1) {
          return {
            text: "",
            toolCalls: [{ id: "tc-deny", name: "bash", args: { command: "rm -rf /" } }],
          };
        }
        onTextDelta("Understood, denied.");
        return { text: "Understood, denied.", toolCalls: [] };
      },
      evaluatePolicy: async () => "deny",
      consumeSteering: async () => [],
      onEvent: () => undefined,
    });

    expect(execSpy).not.toHaveBeenCalled();
    expect(result.toolResults[0]?.isError).toBe(true);
    expect(result.finalText).toBe("Understood, denied.");
  });

  it("handles registry extensions, unknown tools, tool exceptions, and maxSteps limit", async () => {
    const registry = createRegistry();
    registry.registerQuestionUi(async () => ({ choice: "A", letAgentDecide: false }));
    expect(registry.getQuestionUi()).toBeDefined();

    registry.registerFormatter("plain", (e) => e.type);
    expect(registry.getFormatter("plain")?.({ type: "done", sessionId: "s", text: "" })).toBe("done");

    registry.registerPromptVariable("project", () => "ishai");
    expect(await registry.listPromptVariables().project?.({ cwd: "." })).toBe("ishai");

    registry.registerCommand(() => undefined);
    expect(registry.listCommandRegistrars()).toHaveLength(1);

    registry.registerTool({
      name: "boom",
      description: "always throws",
      category: "read",
      inputSchema: z.object({}),
      execute: async () => {
        throw new Error("exploded");
      },
    });
    registry.registerTool({
      name: "temp",
      description: "removable",
      category: "read",
      inputSchema: z.object({}),
      execute: async () => "ok",
    });
    registry.unregisterTool("temp");
    expect(registry.getTool("temp")).toBeUndefined();

    const result = await runAgentLoop({
      sessionId: "sess-3",
      parentSubId: null,
      systemPrompt: "sys",
      history: [],
      userInput: "trigger errors",
      registry,
      cwd: process.cwd(),
      maxSteps: 1,
      llm: async () => ({
        text: "",
        toolCalls: [
          { id: "1", name: "missing_tool", args: {} },
          { id: "2", name: "boom", args: {} },
        ],
      }),
      evaluatePolicy: async () => "allow",
      consumeSteering: async () => [],
      onEvent: () => undefined,
    });

    expect(result.toolResults[0]?.output).toContain("not registered");
    expect(result.toolResults[1]?.output).toContain("exploded");
    expect(result.finalText).toContain("maximum step limit");
  });

  it("checks goal completion on turn-end and continues running when incomplete and unblocked", async () => {
    expect(parseCompletionCheck('{"status":"continue","reason":"step 2 left"}')).toEqual({
      status: "continue",
      reason: "step 2 left",
    });
    expect(parseCompletionCheck('```json\n{"status":"blocked","reason":"need key"}\n```')).toEqual({
      status: "blocked",
      reason: "need key",
    });
    expect(parseCompletionCheck("not json at all")).toEqual({ status: "complete" });

    const registry = createRegistry();
    const events: AgentEvent[] = [];
    let callCount = 0;

    const result = await runAgentLoop({
      sessionId: "sess-cont",
      parentSubId: null,
      systemPrompt: "sys",
      history: [],
      userInput: "Write file and verify tests",
      registry,
      cwd: process.cwd(),
      maxContinuations: 2,
      llm: async ({ onTextDelta }) => {
        callCount += 1;
        if (callCount === 1) {
          onTextDelta("I planned step 1.");
          return { text: "I planned step 1.", toolCalls: [] };
        }
        onTextDelta("All steps completed!");
        return { text: "All steps completed!", toolCalls: [] };
      },
      verifyCompletion: async ({ assistantText }) =>
        assistantText.includes("All steps completed")
          ? { status: "complete", reason: "done" }
          : {
              status: "continue",
              reason: "only planned step 1",
              nextInstruction: "execute remaining steps",
            },
      evaluatePolicy: async () => "allow",
      consumeSteering: async () => [],
      onEvent: (e) => events.push(e),
    });

    expect(callCount).toBe(2);
    expect(result.finalText).toBe("All steps completed!");
    expect(events.some((e) => e.type === "continue")).toBe(true);

    // Stops immediately when verifier reports "blocked"
    let blockedCalls = 0;
    const blockedRes = await runAgentLoop({
      sessionId: "sess-blk",
      parentSubId: null,
      systemPrompt: "sys",
      history: [],
      userInput: "Deploy",
      registry,
      cwd: process.cwd(),
      llm: async () => {
        blockedCalls += 1;
        return { text: "Need your credentials", toolCalls: [] };
      },
      verifyCompletion: async () => ({ status: "blocked", reason: "waiting on user" }),
      evaluatePolicy: async () => "allow",
      consumeSteering: async () => [],
      onEvent: () => undefined,
    });
    expect(blockedCalls).toBe(1);
    expect(blockedRes.finalText).toBe("Need your credentials");
  });

  it("resets consecutive continuation counter after productive tool calls", async () => {
    const registry = createRegistry();
    registry.registerTool({
      name: "noop",
      description: "no-op",
      category: "read",
      inputSchema: z.object({}),
      execute: async () => "ok",
    });

    // maxContinuations = 1:
    // step 1: narration-only -> continue (consecutive = 1)
    // step 2: tool call -> resets consecutive = 0
    // step 3: narration-only -> continue (consecutive = 1, still allowed!)
    // step 4: final answer -> complete
    let step = 0;
    const result = await runAgentLoop({
      sessionId: "sess-reset",
      parentSubId: null,
      systemPrompt: "sys",
      history: [],
      userInput: "Finish multi-part task",
      registry,
      cwd: process.cwd(),
      maxContinuations: 1,
      llm: async () => {
        step += 1;
        if (step === 1) return { text: "Starting part 1.", toolCalls: [] };
        if (step === 2) return { text: "", toolCalls: [{ id: "tc-1", name: "noop", args: {} }] };
        if (step === 3) return { text: "Starting part 2.", toolCalls: [] };
        return { text: "All done!", toolCalls: [] };
      },
      verifyCompletion: async ({ assistantText }) =>
        assistantText === "All done!"
          ? { status: "complete" }
          : { status: "continue", reason: "more work remains" },
      evaluatePolicy: async () => "allow",
      consumeSteering: async () => [],
      onEvent: () => undefined,
    });

    expect(step).toBe(4);
    expect(result.finalText).toBe("All done!");
  });
});
