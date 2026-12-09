import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export interface AgentsMdEntry {
  readonly path: string;
  readonly content: string;
}

const collectAncestors = (
  startDir: string,
  stopDir?: string,
): readonly string[] => {
  const stopResolved = stopDir ? resolve(stopDir) : null;
  const walk = (dir: string, acc: readonly string[]): readonly string[] => {
    const next = [dir, ...acc];
    if (stopResolved && dir === stopResolved) return next;
    const parent = dirname(dir);
    if (parent === dir) return next;
    return walk(parent, next);
  };
  return walk(resolve(startDir), []);
};

const tryReadFile = async (filePath: string): Promise<AgentsMdEntry | null> => {
  try {
    const content = await readFile(filePath, "utf8");
    return { path: filePath, content: content.trim() };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EISDIR") return null;
    throw error;
  }
};

export const discoverAgentsMd = async (options: {
  readonly cwd: string;
  readonly homeDir?: string;
  readonly stopDir?: string;
}): Promise<readonly AgentsMdEntry[]> => {
  const home = options.homeDir ?? homedir();
  const candidates: readonly string[] = [
    join(home, ".agents", "AGENTS.md"),
    ...collectAncestors(options.cwd, options.stopDir).flatMap((dir) => [
      join(dir, ".agents", "AGENTS.md"),
      join(dir, "AGENTS.md"),
    ]),
  ];

  const uniqueCandidates = Array.from(new Set(candidates.map((p) => resolve(p))));
  const results = await Promise.all(uniqueCandidates.map(tryReadFile));
  return results.filter((entry): entry is AgentsMdEntry => entry !== null && entry.content.length > 0);
};

export const formatAgentsMd = (entries: readonly AgentsMdEntry[]): string =>
  entries
    .map((entry) => `<!-- AGENTS.md: ${entry.path} -->\n${entry.content}`)
    .join("\n\n");
