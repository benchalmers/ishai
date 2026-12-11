import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { z } from "zod";
import type { ToolDefinition } from "@ishai/core";

const DEFAULT_IGNORES = new Set(["node_modules", ".git", "dist", "coverage"]);

export const expandBraces = (pattern: string): readonly string[] => {
  const openIdx = pattern.indexOf("{");
  if (openIdx === -1) return [pattern];

  const closeIdx = pattern.indexOf("}", openIdx + 1);
  if (closeIdx === -1) return [pattern];

  const prefix = pattern.slice(0, openIdx);
  const body = pattern.slice(openIdx + 1, closeIdx);
  const suffix = pattern.slice(closeIdx + 1);
  const options = body.split(",").map((part) => part.trim());

  return options.flatMap((option) => expandBraces(`${prefix}${option}${suffix}`));
};

const singleGlobToSource = (pattern: string): string =>
  pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "__GLOBSTAR_SLASH__")
    .replace(/\*\*/g, "__GLOBSTAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/__GLOBSTAR_SLASH__/g, "(?:.*/)?")
    .replace(/__GLOBSTAR__/g, ".*");

export const globToRegExp = (pattern: string): RegExp => {
  const normalized = pattern.replace(/\\/g, "/");
  const alternatives = expandBraces(normalized).map(singleGlobToSource);
  const combined =
    alternatives.length === 1 ? alternatives[0] : `(?:${alternatives.join("|")})`;
  return new RegExp(`^${combined}$`);
};

export const includeToRegExp = (include: string): RegExp => {
  const normalized = include.replace(/\\/g, "/");
  return normalized.includes("/")
    ? globToRegExp(normalized)
    : globToRegExp(`**/${normalized}`);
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
    return matched.length > 0
      ? matched.join("\n")
      : `(no matches for pattern "${pattern}")`;
  },
});

export const createGrepTool = (): ToolDefinition<{
  readonly pattern: string;
  readonly include?: string;
  readonly cwd?: string;
  readonly caseInsensitive?: boolean;
  readonly maxResults?: number;
}> => ({
  name: "grep",
  description: "Search file contents in the workspace (or an optional directory) using a regular expression and return matching file:line: text entries.",
  category: "read",
  inputSchema: z.object({
    pattern: z.string().min(1),
    include: z.string().optional(),
    cwd: z.string().optional(),
    caseInsensitive: z.boolean().optional(),
    maxResults: z.number().int().positive().optional(),
  }),
  execute: async ({ pattern, include, cwd, caseInsensitive, maxResults }, ctx) => {
    const baseDir = cwd ? resolve(ctx.cwd, cwd) : ctx.cwd;
    const flags = caseInsensitive ? "i" : "";
    const matcher = new RegExp(pattern, flags);
    const includeRegex = include ? includeToRegExp(include) : null;
    const limit = maxResults ?? 100;

    const allFiles = await walkFiles(baseDir, baseDir, 2000);
    const candidateFiles = includeRegex
      ? allFiles.filter((f) => includeRegex.test(f))
      : allFiles;

    const matchLists = await Promise.all(
      candidateFiles.map(async (relPath): Promise<readonly string[]> => {
        try {
          const content = await readFile(join(baseDir, relPath), "utf8");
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

    const results = matchLists.flat().slice(0, limit);
    if (results.length > 0) return results.join("\n");
    return include
      ? `(no matches for "${pattern}" in "${include}")`
      : `(no matches for "${pattern}")`;
  },
});
