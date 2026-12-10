export const UI_MESSAGES = {
  letAgentDecideOption: "Let the agent make its own best decision",
  promptFooter: "Enter choice number, press Enter to let the agent decide, or type a custom response: ",
  toolCallPrefix: "[tool]",
  toolResultPrefix: "[result]",
  toolErrorPrefix: "[tool-error]",
  steerPrefix: "[steer]",
  continuePrefix: "[continue]",
  sessionPrefix: "[session]",
  errorPrefix: "[error]",
  approvalPrompt: (toolName: string, argsPreview: string): string =>
    `Allow tool "${toolName}" with ${argsPreview}? [y/N]: `,
} as const;
