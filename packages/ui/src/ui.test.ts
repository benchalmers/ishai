import { describe, expect, it } from "vitest";
import { PassThrough } from "node:stream";
import {
  createTerminalQuestionUi,
  formatAgentEvent,
  formatStreamChunk,
  parseQuestionChoice,
  promptToolApproval,
  renderQuestionPromptText,
} from "./index.js";

describe("@ishai/ui", () => {
  it("renders multiple-choice question prompt with a built-in Let agent decide option", () => {
    const rendered = renderQuestionPromptText({
      question: "Choose a database?",
      options: ["SQLite (Recommended)", "Postgres"],
    });

    expect(rendered).toContain("Choose a database?");
    expect(rendered).toContain("1. SQLite (Recommended)");
    expect(rendered).toContain("2. Postgres");
    expect(rendered).toContain("3. Let the agent make its own best decision");
  });

  it("parses numeric choices, let-agent-decide, and custom text answers", () => {
    const prompt = {
      question: "Pick one",
      options: ["Alpha", "Beta"],
    };

    expect(parseQuestionChoice(prompt, "1")).toEqual({
      choice: "Alpha",
      letAgentDecide: false,
    });
    expect(parseQuestionChoice(prompt, "3")).toEqual({
      choice: null,
      letAgentDecide: true,
    });
    expect(parseQuestionChoice(prompt, "")).toEqual({
      choice: null,
      letAgentDecide: true,
    });
    expect(parseQuestionChoice(prompt, "Gamma custom")).toEqual({
      choice: null,
      letAgentDecide: false,
      customText: "Gamma custom",
    });
  });

  it("formats JSONL agent events and plain text cleanly for `ishai format`", () => {
    const toolFormatted = formatAgentEvent({
      type: "tool-call",
      id: "1",
      name: "read",
      args: { path: "README.md" },
    });
    expect(toolFormatted).toContain("read");
    expect(toolFormatted).toContain("README.md");

    const textFormatted = formatAgentEvent({
      type: "text-delta",
      delta: "Hello world",
    });
    expect(textFormatted).toBe("Hello world");

    const rawFormatted = formatStreamChunk("Plain text line\n");
    expect(rawFormatted).toContain("Plain text line");

    expect(
      formatAgentEvent({ type: "session", sessionId: "s1", parentSubId: null }, { color: true }),
    ).toContain("s1");
    expect(
      formatAgentEvent(
        { type: "tool-result", id: "1", name: "read", output: "ok", isError: false },
        { color: true },
      ),
    ).toContain("ok");
    expect(
      formatAgentEvent(
        { type: "tool-result", id: "1", name: "bash", output: "x".repeat(250), isError: true },
        { color: true },
      ),
    ).toContain("...");
    expect(
      formatAgentEvent({ type: "steer", id: "st", message: "pivot" }, { color: true }),
    ).toContain("pivot");
    expect(
      formatAgentEvent({ type: "continue", attempt: 1, reason: "finish tests" }, { color: true }),
    ).toContain("finish tests");
    expect(
      formatAgentEvent({ type: "question", prompt: { question: "Q?", options: ["A"] } }),
    ).toContain("Q?");
    expect(formatAgentEvent({ type: "done", sessionId: "s1", text: "fin" })).toBe("\n");
    expect(formatAgentEvent({ type: "error", message: "boom" }, { color: true })).toContain("boom");
    expect(formatStreamChunk("{bad json}\n")).toContain("{bad json}");
  });

  it("handles interactive and non-interactive terminal question UI and tool approvals", async () => {
    const nonInteractive = createTerminalQuestionUi({ nonInteractive: true });
    expect(
      await nonInteractive({ question: "Q?", options: ["A", "B"] }),
    ).toEqual({ choice: null, letAgentDecide: true });

    const input = new PassThrough();
    const output = new PassThrough();
    input.end("2\n");
    const interactive = createTerminalQuestionUi({ input, output });
    expect(
      await interactive({ question: "Q?", options: ["A", "B"] }),
    ).toEqual({ choice: "B", letAgentDecide: false });

    const approveIn = new PassThrough();
    const approveOut = new PassThrough();
    approveIn.end("y\n");
    expect(
      await promptToolApproval("write", { path: "a.txt" }, { input: approveIn, output: approveOut }),
    ).toBe("allow");

    const denyIn = new PassThrough();
    const denyOut = new PassThrough();
    denyIn.end("n\n");
    expect(
      await promptToolApproval("bash", { command: "rm" }, { input: denyIn, output: denyOut }),
    ).toBe("deny");
  });
});
