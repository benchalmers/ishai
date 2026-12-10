import { SUBAGENT_MESSAGES } from "./messages.js";

export const generateSubagentsPrompt = (): string =>
  [
    SUBAGENT_MESSAGES.promptHeading,
    "",
    SUBAGENT_MESSAGES.promptIntro,
    "",
    ...SUBAGENT_MESSAGES.promptGuidelines,
  ].join("\n");
