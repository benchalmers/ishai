import { isAbsolute, relative, resolve } from "node:path";
import type { ToolCategory } from "@ishai/core";

export type PolicyAction = "allow" | "ask" | "deny";

export const DEFAULT_SENSITIVE_COMMANDS: readonly string[] = [
  "ssh",
  "scp",
  "sftp",
  "rsync",
  "sudo",
  "su",
  "doas",
  "runas",
];

export interface PolicyConfig {
  readonly defaultPolicy: PolicyAction;
  readonly policy: Readonly<Record<string, PolicyAction>>;
  readonly workspaceSandbox?: boolean;
  readonly yolo?: boolean;
  readonly auto?: boolean;
  readonly readonly?: boolean;
  readonly sensitiveCommands?: readonly string[];
}

export interface PolicyFlags {
  readonly auto?: boolean;
  readonly readonly?: boolean;
  readonly yolo?: boolean;
}

export interface PolicyEvalContext {
  readonly cwd?: string;
  readonly allowedDirs?: readonly string[];
  readonly args?: Readonly<Record<string, unknown>>;
}

export interface BashAnalysis {
  readonly requiresPermission: boolean;
  readonly reason?: string;
}

export const isPathInsideDir = (targetPath: string, baseDir: string): boolean => {
  const normalizedBase = resolve(baseDir);
  const normalizedTarget = resolve(normalizedBase, targetPath);
  const rel = relative(normalizedBase, normalizedTarget);
  if (rel === "") return true;
  return !rel.startsWith("..") && !isAbsolute(rel);
};

const stripUrls = (command: string): string =>
  command.replace(/\bhttps?:\/\/[^\s"'`]+/gi, " ");

const tokenizeShell = (command: string): readonly string[] => {
  const matches = command.match(/"[^"]*"|'[^']*'|[^\s;|&()<>]+/g) ?? [];
  return matches.map((tok) => tok.replace(/^["']|["']$/g, ""));
};

const isIgnoredSafePath = (token: string): boolean =>
  token === "/dev/null" || token === "/dev/stdout" || token === "/dev/stderr";

const looksLikeAbsoluteFsPath = (token: string): boolean => {
  if (isIgnoredSafePath(token)) return false;
  // Windows drive path (e.g. C:\foo or C:/foo)
  if (/^[a-zA-Z]:[\\/]/.test(token)) return true;
  // Unix absolute path with at least one path segment after leading / (avoids single-letter flags like /c)
  if (/^\/[a-zA-Z0-9._-]{2,}/.test(token) || /^\/[^/]+\//.test(token)) return true;
  return false;
};

const looksLikeHomeRef = (token: string): boolean =>
  token === "~" ||
  token.startsWith("~/") ||
  token.startsWith("~\\") ||
  token.includes("$HOME") ||
  token.includes("${HOME}") ||
  token.toUpperCase().includes("$ENV:USERPROFILE") ||
  token.toUpperCase().includes("%USERPROFILE%");

const isPathInsideAnyDir = (
  targetPath: string,
  baseDir: string,
  extraAllowedDirs: readonly string[] = [],
): boolean => {
  if (isPathInsideDir(targetPath, baseDir)) return true;
  return extraAllowedDirs.some((dir) => isPathInsideDir(targetPath, dir));
};

const analyzeToken = (
  token: string,
  cwd: string,
  extraAllowedDirs: readonly string[] = [],
): BashAnalysis | null => {
  if (looksLikeHomeRef(token)) {
    return {
      requiresPermission: true,
      reason: `Home directory path "${token}" is outside workspace`,
    };
  }

  if (
    token === ".." ||
    token.startsWith("../") ||
    token.startsWith("..\\") ||
    token.includes("/../") ||
    token.includes("\\..\\")
  ) {
    if (!isPathInsideAnyDir(token, cwd, extraAllowedDirs)) {
      return {
        requiresPermission: true,
        reason: `Relative path "${token}" escapes workspace`,
      };
    }
  }

  if (looksLikeAbsoluteFsPath(token) && !isPathInsideAnyDir(token, cwd, extraAllowedDirs)) {
    return {
      requiresPermission: true,
      reason: `Absolute path "${token}" is outside workspace`,
    };
  }

  return null;
};

const analyzeSegment = (
  segment: string,
  cwd: string,
  sensitiveSet: ReadonlySet<string>,
  extraAllowedDirs: readonly string[] = [],
): BashAnalysis | null => {
  const tokens = tokenizeShell(segment);
  const firstCmd = tokens.find((t) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(t));
  if (firstCmd) {
    const baseCmd = firstCmd.split(/[\\/]/).pop()?.toLowerCase() ?? "";
    if (sensitiveSet.has(baseCmd)) {
      return {
        requiresPermission: true,
        reason: `Sensitive command "${baseCmd}" requires permission`,
      };
    }
  }

  return tokens
    .map((token) => analyzeToken(token, cwd, extraAllowedDirs))
    .find((res): res is BashAnalysis => res !== null) ?? null;
};

export const analyzeBashCommand = (
  command: string,
  cwd: string,
  sensitiveCommands: readonly string[] = DEFAULT_SENSITIVE_COMMANDS,
  extraAllowedDirs: readonly string[] = [],
): BashAnalysis => {
  const cleaned = stripUrls(command);
  const sensitiveSet = new Set(sensitiveCommands.map((c) => c.toLowerCase()));

  const segments = cleaned
    .split(/(?:&&|\|\||[;|\n`])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const flagged = segments
    .map((segment) => analyzeSegment(segment, cwd, sensitiveSet, extraAllowedDirs))
    .find((res): res is BashAnalysis => res !== null);

  return flagged ?? { requiresPermission: false };
};

export const evaluateToolPolicy = (
  toolName: string,
  category: ToolCategory,
  config: PolicyConfig,
  flags: PolicyFlags,
  context?: PolicyEvalContext,
): PolicyAction => {
  const isYolo = flags.yolo ?? config.yolo ?? false;
  if (isYolo) return "allow";

  const isReadonly = flags.readonly ?? config.readonly ?? false;
  if (isReadonly && category !== "read" && category !== "interactive") {
    return "deny";
  }

  const configured = config.policy[toolName] ?? config.defaultPolicy;
  if (configured === "deny") return "deny";
  const isAuto = flags.auto ?? config.auto ?? false;
  if (isAuto) return "allow";

  const sandboxEnabled = config.workspaceSandbox ?? false;
  if (sandboxEnabled && context?.cwd) {
    if ((toolName === "write" || toolName === "edit") && typeof context.args?.path === "string") {
      return isPathInsideDir(context.args.path, context.cwd) ? "allow" : "ask";
    }

    if (toolName === "bash" && typeof context.args?.command === "string") {
      const analysis = analyzeBashCommand(
        context.args.command,
        context.cwd,
        config.sensitiveCommands ?? DEFAULT_SENSITIVE_COMMANDS,
        context.allowedDirs ?? [],
      );
      return analysis.requiresPermission ? "ask" : "allow";
    }
  }

  return configured;
};
