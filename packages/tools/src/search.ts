import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { z } from "zod";
import type { ToolDefinition } from "@ishai/core";

const DEFAULT_IGNORES = new Set(["node_modules", ".git", "dist", "coverage"]);

export const globToRegExp = (pattern: string): RegExp => {
  const normalized = pattern.replace(/\\/g, "/");
  const escaped = normalized
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "__GLOBSTAR_SLASH__")
    .replace(/\*\*/g, "__GLOBSTAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/__GLOBSTAR_SLASH__/g, "(?:.*/)?")
    .replace(/__GLOBSTAR__/g, ".*");
  return new RegExp(`^${escaped}$`);
};

const walkFiles = async (
  rootDir: string,
  currentDir: string,
  maxFiles: number,
): Promise<readonly string[]> => {
  const entries = await readdir(currentDir, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];

  const subDirs = entries.filter(
    (entry) => entry.isDirectory() && !DEFAULT_IGNORES.has(entry.name),
  );
  const directFiles = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(rootDir, join(currentDir, entry.name)).replace(/\\/g, "/"));

  files.push(...directFiles);
  if (files.length >= maxFiles) return files.slice(0, maxFiles);

  const nested = await Promise.all(
    subDirs.map((dir) => walkFiles(rootDir, join(currentDir, dir.name), maxFiles)),
  );
  return [...files, ...nested.flat()].slice(0, maxFiles);
};

export const createGlobTool = (): ToolDefinition<{
  readonly pattern: string;
  readonly cwd?: string;
  readonly maxResults?: number;
}> => ({
  name: "glob",
  description: "Find files matching a glob pattern (e.g. '**/*.ts', 'src/*.json') inside the workspace.",
  category: "read",
  inputSchema: z.object({
    pattern: z.string().min(1),
    cwd: z.string().optional(),
    maxResults: z.number().int().positive().optional(),
  }),
  execute: async ({ pattern, cwd, maxResults }, ctx) => {
    const baseDir = cwd ? resolve(ctx.cwd, cwd) : ctx.cwd;
    const regex = globToRegExp(pattern);
    const allFiles = await walkFiles(baseDir, baseDir, 5000);
    const matched = allFiles
      .filter((relPath) => regex.test(relPath))
      .slice(0, maxResults ?? 200);
    return matched.join("\n");
  },
});

export const createGrepTool = (): ToolDefinition<{
  readonly pattern: string;
  readonly include?: string;
  readonly caseInsensitive?: boolean;
  readonly maxResults?: number;
}> => ({
  name: "grep",
  description: "Search file contents in the workspace using a regular expression and return matching file:line: text entries.",
  category: "read",
  inputSchema: z.object({
    pattern: z.string().min(1),
    include: z.string().optional(),
    caseInsensitive: z.boolean().optional(),
    maxResults: z.number().int().positive().optional(),
  }),
  execute: async ({ pattern, include, caseInsensitive, maxResults }, ctx) => {
    const flags = caseInsensitive ? "i" : "";
    const matcher = new RegExp(pattern, flags);
    const includeRegex = include ? globToRegExp(include) : null;
    const limit = maxResults ?? 100;

    const allFiles = await walkFiles(ctx.cwd, ctx.cwd, 2000);
    const candidateFiles = includeRegex
      ? allFiles.filter((f) => includeRegex.test(f))
      : allFiles;

    const matchLists = await Promise.all(
      candidateFiles.map(async (relPath): Promise<readonly string[]> => {
        try {
          const content = await readFile(join(ctx.cwd, relPath), "utf8");
          if (content.includes("\u0000")) return [];
          return content
            .split("\n")
            .map((line, idx) => ({ line, num: idx + 1 }))
            .filter(({ line }) => matcher.test(line))
            .map(({ line, num }) => `${relPath}:${num}: ${line.trimEnd()}`);
        } catch {
          return [];
        }
      }),
    );

    return matchLists.flat().slice(0, limit).join("\n");
  },
});
