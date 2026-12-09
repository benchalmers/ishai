import type { ToolCategory } from "@cliai/core";

export type PolicyAction = "allow" | "ask" | "deny";

export interface PolicyConfig {
  readonly defaultPolicy: PolicyAction;
  readonly policy: Readonly<Record<string, PolicyAction>>;
}

export interface PolicyFlags {
  readonly auto?: boolean;
  readonly readonly?: boolean;
}

export const evaluateToolPolicy = (
  toolName: string,
  category: ToolCategory,
  config: PolicyConfig,
  flags: PolicyFlags,
): PolicyAction => {
  if (flags.readonly && category !== "read" && category !== "interactive") {
    return "deny";
  }

  const configured = config.policy[toolName] ?? config.defaultPolicy;
  if (configured === "deny") return "deny";
  if (flags.auto) return "allow";
  return configured;
};
