import type { AgentEvent } from "@ishai/core";
import { UI_MESSAGES } from "./messages.js";

const ANSI = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  cyan: "\x1b[36m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  green: "\x1b[32m",
} as const;

export const formatAgentEvent = (
  event: AgentEvent,
  options: { readonly color?: boolean } = {},
): string => {
  const color = options.color ?? false;
  const wrap = (code: string, text: string): string =>
    color ? `${code}${text}${ANSI.reset}` : text;

  switch (event.type) {
    case "session":
      return `${wrap(ANSI.dim, `${UI_MESSAGES.sessionPrefix} ${event.sessionId}`)}\n`;
    case "text-delta":
      return event.delta;
    case "tool-call":
      return `\n${wrap(ANSI.cyan, `${UI_MESSAGES.toolCallPrefix} ${event.name}`)} ${JSON.stringify(event.args)}\n`;
    case "tool-result": {
      const prefix = event.isError
        ? wrap(ANSI.red, `${UI_MESSAGES.toolErrorPrefix} ${event.name}`)
        : wrap(ANSI.green, `${UI_MESSAGES.toolResultPrefix} ${event.name}`);
      const preview = event.output.length > 200 ? `${event.output.slice(0, 200)}...` : event.output;
      return `${prefix} ${preview}\n`;
    }
    case "steer":
      return `\n${wrap(ANSI.yellow, `${UI_MESSAGES.steerPrefix} ${event.message}`)}\n`;
    case "continue":
      return `\n${wrap(ANSI.yellow, `${UI_MESSAGES.continuePrefix} (${event.attempt}) ${event.reason}`)}\n`;
    case "question":
      return `\n${wrap(ANSI.yellow, `[question] ${event.prompt.question}`)}\n`;
    case "done":
      return "\n";
    case "error":
      return `\n${wrap(ANSI.red, `${UI_MESSAGES.errorPrefix} ${event.message}`)}\n`;
  }
};

export const formatStreamChunk = (
  chunk: string,
  options: { readonly color?: boolean } = {},
): string =>
  chunk
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
        return line;
      }
      try {
        const parsed = JSON.parse(trimmed) as AgentEvent;
        if (parsed && typeof parsed.type === "string") {
          return formatAgentEvent(parsed, options).replace(/\n$/, "");
        }
        return line;
      } catch {
        return line;
      }
    })
    .join("\n");
