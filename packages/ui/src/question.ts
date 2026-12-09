import { createInterface } from "node:readline/promises";
import type { QuestionAnswer, QuestionPrompt, QuestionUiHandler } from "@cliai/core";
import { UI_MESSAGES } from "./messages.js";

export const renderQuestionPromptText = (prompt: QuestionPrompt): string => {
  const numbered = prompt.options.map((opt, idx) => `  ${idx + 1}. ${opt}`);
  const decideNumber = prompt.options.length + 1;
  const decideLine = `  ${decideNumber}. ${UI_MESSAGES.letAgentDecideOption}`;
  return ["", prompt.question, ...numbered, decideLine, ""].join("\n");
};

export const parseQuestionChoice = (
  prompt: QuestionPrompt,
  rawInput: string,
): QuestionAnswer => {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return { choice: null, letAgentDecide: true };
  }

  const parsedNum = Number.parseInt(trimmed, 10);
  const isPureInt = /^\d+$/.test(trimmed);
  if (isPureInt && parsedNum >= 1 && parsedNum <= prompt.options.length) {
    return {
      choice: prompt.options[parsedNum - 1] ?? null,
      letAgentDecide: false,
    };
  }

  if (isPureInt && parsedNum === prompt.options.length + 1) {
    return { choice: null, letAgentDecide: true };
  }

  return {
    choice: null,
    letAgentDecide: false,
    customText: trimmed,
  };
};

export const createTerminalQuestionUi = (options: {
  readonly input?: NodeJS.ReadableStream;
  readonly output?: NodeJS.WritableStream;
  readonly nonInteractive?: boolean;
} = {}): QuestionUiHandler => {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stderr;

  return async (prompt) => {
    if (options.nonInteractive) {
      return { choice: null, letAgentDecide: true };
    }

    output.write(renderQuestionPromptText(prompt));
    const rl = createInterface({ input, output });
    try {
      const answer = await rl.question(UI_MESSAGES.promptFooter);
      return parseQuestionChoice(prompt, answer);
    } finally {
      rl.close();
    }
  };
};

export const promptToolApproval = async (
  toolName: string,
  args: Readonly<Record<string, unknown>>,
  options: {
    readonly input?: NodeJS.ReadableStream;
    readonly output?: NodeJS.WritableStream;
  } = {},
): Promise<"allow" | "deny"> => {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stderr;
  const preview = JSON.stringify(args).slice(0, 120);
  const rl = createInterface({ input, output });
  try {
    const reply = await rl.question(UI_MESSAGES.approvalPrompt(toolName, preview));
    return reply.trim().toLowerCase().startsWith("y") ? "allow" : "deny";
  } finally {
    rl.close();
  }
};
