import type { ToolDefinition } from "@cliai/core";
import { CODEMODE_MESSAGES } from "./messages.js";

const formatToolCallSignature = (name: string): string =>
  /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
    ? `await tools.${name}(args)`
    : `await tools[${JSON.stringify(name)}](args)`;

export const generateCodemodePrompt = (
  tools: readonly ToolDefinition[],
): string => {
  const exposed = tools.filter((t) => t.name !== "codemode");
  if (exposed.length === 0) return "";

  const toolLines = exposed.map(
    (t) => `- \`${formatToolCallSignature(t.name)}\` — ${t.description}`,
  );

  return [
    CODEMODE_MESSAGES.promptHeading,
    "",
    CODEMODE_MESSAGES.promptIntro,
    "",
    ...CODEMODE_MESSAGES.promptGuidelines,
    "",
    "### Available `tools` in Code Mode",
    ...toolLines,
  ].join("\n");
};
