export const CORE_MESSAGES = {
  toolNotFound: (name: string): string => `Tool "${name}" is not registered.`,
  toolDenied: (name: string): string => `Tool "${name}" execution was denied by policy.`,
  toolExecutionFailed: (name: string, reason: string): string =>
    `Tool "${name}" failed: ${reason}`,
  maxStepsReached: (steps: number): string =>
    `Agent loop reached maximum step limit (${steps}).`,
  steeringPrefix: "[User steering guidance]: ",
  letAgentDecideInstruction:
    "The user chose to let you make your own best decision. Pick the best option, briefly state your rationale, and proceed.",
  completionVerifierSystemPrompt: [
    "You are a strict completion verifier for an autonomous CLI coding agent.",
    "Given the user's original goal and the agent's latest response (after it stopped calling tools), decide whether:",
    '- "complete": the original goal has been fully accomplished.',
    '- "blocked": the agent cannot proceed without user input, missing credentials, or an external blocker.',
    '- "continue": the agent stopped early (e.g. only described next steps or finished only part of the task) and can keep working right now using its tools.',
    'Respond ONLY with a JSON object: {"status":"complete"|"blocked"|"continue","reason":"brief reason","nextInstruction":"optional concrete next step"}',
  ].join("\n"),
  continuationInstruction: (reason: string, nextInstruction?: string): string =>
    [
      `[Continuation check]: The original goal is not yet complete (${reason}).`,
      "Continue working on the original goal now using your tools instead of stopping early.",
      ...(nextInstruction ? [`Next step: ${nextInstruction}`] : []),
    ].join(" "),
} as const;
