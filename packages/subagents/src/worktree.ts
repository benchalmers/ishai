import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { WorktreeInfo } from "./types.js";

const execFileAsync = promisify(execFile);

export const createGitWorktree = async (
  cwd: string,
  stateDir: string,
  subagentId: string,
): Promise<WorktreeInfo> => {
  const { stdout } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], { cwd });
  const repoRoot = stdout.trim();
  const worktreesDir = join(stateDir, "worktrees");
  await mkdir(worktreesDir, { recursive: true });

  const worktreePath = join(worktreesDir, subagentId);
  const branch = `ishai/subagent-${subagentId}`;

  await execFileAsync(
    "git",
    ["worktree", "add", "-b", branch, worktreePath],
    { cwd: repoRoot },
  );

  return { repoRoot, path: worktreePath, branch };
};

export const removeGitWorktree = async (info: WorktreeInfo): Promise<void> => {
  await execFileAsync(
    "git",
    ["worktree", "remove", "--force", info.path],
    { cwd: info.repoRoot },
  );
};
