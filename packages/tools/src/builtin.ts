import { exec } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { platform } from "node:os";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  CORE_MESSAGES,
  type QuestionAnswer,
  type QuestionPrompt,
  type ToolDefinition,
} from "@ishai/core";
import { createGlobTool, createGrepTool } from "./search.js";
import { createWebFetchTool } from "./web-fetch.js";

const execAsync = promisify(exec);

export interface BuiltinToolDeps {
  readonly askQuestion: (prompt: QuestionPrompt) => Promise<QuestionAnswer>;
  readonly runIshai: (
    args: readonly string[],
    options: { readonly cwd: string; readonly configDir?: string },
  ) => Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }>;
  readonly activateSkill?: (name: string) => Promise<string>;
  readonly shell?: string;
}

const resolvePath = (cwd: string, target: string): string => resolve(cwd, target);

const createReadTool = (): ToolDefinition<{
  readonly path: string;
  readonly startLine?: number;
  readonly endLine?: number;
}> => ({
  name: "read",
  description: "Read the contents of a file, optionally restricted to a 1-based inclusive line range.",
  category: "read",
  inputSchema: z.object({
    path: z.string().min(1),
    startLine: z.number().int().positive().optional(),
    endLine: z.number().int().positive().optional(),
  }),
  execute: async ({ path, startLine, endLine }, ctx) => {
    const content = await readFile(resolvePath(ctx.cwd, path), "utf8");
    if (startLine === undefined && endLine === undefined) return content;
    const lines = content.split("\n");
    const startIdx = Math.max(0, (startLine ?? 1) - 1);
    const endIdx = endLine ?? lines.length;
    return lines.slice(startIdx, endIdx).join("\n");
  },
});

const createWriteTool = (): ToolDefinition<{
  readonly path: string;
  readonly content: string;
}> => ({
  name: "write",
  description: "Create or overwrite a file with the provided contents.",
  category: "write",
  inputSchema: z.object({
    path: z.string().min(1),
    content: z.string(),
  }),
  execute: async ({ path, content }, ctx) => {
    const fullPath = resolvePath(ctx.cwd, path);
    await mkdir(dirname(fullPath), { recursive: true });
    await writeFile(fullPath, content, "utf8");
    return `Wrote ${content.length} bytes to ${path}`;
  },
});

const createEditTool = (): ToolDefinition<{
  readonly path: string;
  readonly target: string;
  readonly replacement: string;
}> => ({
  name: "edit",
  description: "Replace exact target text in an existing file.",
  category: "write",
  inputSchema: z.object({
    path: z.string().min(1),
    target: z.string().min(1),
    replacement: z.string(),
  }),
  execute: async ({ path, target, replacement }, ctx) => {
    const fullPath = resolvePath(ctx.cwd, path);
    const existing = await readFile(fullPath, "utf8");
    if (!existing.includes(target)) {
      throw new Error(`Target text not found in ${path}`);
    }
    const updated = existing.split(target).join(replacement);
    await writeFile(fullPath, updated, "utf8");
    return `Updated ${path}`;
  },
});

const describeShell = (shell?: string, osPlatform: string = platform()): string => {
  if (shell) {
    return `Execute a shell command in the working directory using ${shell}. Commands already run in the working directory.`;
  }
  if (osPlatform === "win32") {
    return "Execute a shell command in the working directory using cmd.exe (Windows CMD syntax — use &&, dir, 2>nul; avoid POSIX syntax like ';', '2>/dev/null', heredocs, 'ls', or '/c/...' paths). Commands already run in the working directory.";
  }
  return "Execute a shell command in the working directory using /bin/sh. Commands already run in the working directory.";
};

const createBashTool = (
  shell?: string,
): ToolDefinition<{
  readonly command: string;
  readonly timeoutMs?: number;
}> => ({
  name: "bash",
  description: describeShell(shell),
  category: "exec",
  inputSchema: z.object({
    command: z.string().min(1),
    timeoutMs: z.number().int().positive().optional(),
  }),
  execute: async ({ command, timeoutMs }, ctx) => {
    try {
      const { stdout, stderr } = await execAsync(command, {
        cwd: ctx.cwd,
        timeout: timeoutMs ?? 30_000,
        maxBuffer: 1024 * 1024 * 5,
        ...(shell ? { shell } : {}),
      });
      return [stdout, stderr].filter((s) => s.length > 0).join("\n");
    } catch (error) {
      const err = error as {
        readonly stdout?: string;
        readonly stderr?: string;
        readonly code?: number;
        readonly message?: string;
      };
      const streams = [err.stdout?.trim(), err.stderr?.trim()].filter(Boolean);
      const detail = streams.length > 0 ? streams.join("\n") : (err.message ?? String(error));
      throw new Error(`Command exited with code ${err.code ?? 1}:\n${detail}`);
    }
  },
});

const createIshaiTool = (
  runIshai: BuiltinToolDeps["runIshai"],
): ToolDefinition<{ readonly args: readonly string[] }> => ({
  name: "ishai",
  description: "Invoke a ishai subcommand (for sub-agents, branching, skills, or prompt tools).",
  category: "orchestrate",
  inputSchema: z.object({
    args: z.array(z.string().min(1)).min(1),
  }),
  execute: async ({ args }, ctx) => {
    const result = await runIshai(args, {
      cwd: ctx.cwd,
      configDir: ctx.configDir,
    });
    if (result.exitCode !== 0) {
      throw new Error(`ishai exited with code ${result.exitCode}: ${result.stderr}`);
    }
    return result.stdout;
  },
});

const createAskQuestionTool = (
  askQuestion: BuiltinToolDeps["askQuestion"],
): ToolDefinition<{
  readonly question: string;
  readonly options: readonly string[];
}> => ({
  name: "ask_question",
  description:
    "Ask the user a multiple-choice question. The user may pick an option, provide custom text, or tell you to make your own best decision.",
  category: "interactive",
  inputSchema: z.object({
    question: z.string().min(1),
    options: z.array(z.string().min(1)).min(1),
  }),
  execute: async ({ question, options }) => {
    const answer = await askQuestion({ question, options });
    return JSON.stringify({
      ...answer,
      instruction: answer.letAgentDecide
        ? CORE_MESSAGES.letAgentDecideInstruction
        : undefined,
    });
  },
});

const createSkillOnTool = (
  activateSkill: (name: string) => Promise<string>,
): ToolDefinition<{ readonly name: string }> => ({
  name: "skill_on",
  description:
    "Turn an enabled skill ON for the current session (until compaction). Returns the full SKILL.md instructions, skill directory path, and available files/scripts, and unlocks reading subfolders and executing scripts inside that skill.",
  category: "read",
  inputSchema: z.object({
    name: z.string().min(1),
  }),
  execute: async ({ name }) => activateSkill(name),
});

export const createBuiltinTools = (
  deps: BuiltinToolDeps,
): readonly ToolDefinition[] => [
  createReadTool() as unknown as ToolDefinition,
  createWriteTool() as unknown as ToolDefinition,
  createEditTool() as unknown as ToolDefinition,
  createGlobTool() as unknown as ToolDefinition,
  createGrepTool() as unknown as ToolDefinition,
  createWebFetchTool() as unknown as ToolDefinition,
  createBashTool(deps.shell) as unknown as ToolDefinition,
  createIshaiTool(deps.runIshai) as unknown as ToolDefinition,
  createAskQuestionTool(deps.askQuestion) as unknown as ToolDefinition,
  ...(deps.activateSkill
    ? [createSkillOnTool(deps.activateSkill) as unknown as ToolDefinition]
    : []),
];
