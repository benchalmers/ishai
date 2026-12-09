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
} as const;
