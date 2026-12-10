export const SUBAGENT_MESSAGES = {
  spawnDesc:
    "Spawn a background ishai subagent in a new durable session (optionally in an isolated git worktree). Returns immediately with its subagent id and sessionId.",
  statusDesc:
    "Check the status and output of a subagent by id, or list all subagents when id is omitted.",
  waitDesc:
    "Wait for a running subagent to finish and return its final output, exit code, and git worktree info.",
  steerDesc:
    "Send mid-call steering guidance (or --abort) to a running subagent's session.",
  cleanupDesc:
    "Stop a running subagent if active and remove its temporary git worktree if one was created.",
  notFound: (id: string): string => `Subagent "${id}" not found.`,
  waitTimeout: (id: string, ms: number): string =>
    `Timed out after ${ms}ms waiting for subagent "${id}" to finish.`,
  promptHeading: "## Subagents (`subagent_*` tools)",
  promptIntro:
    "You can delegate independent or parallel tasks to background `ishai` subagents. Each subagent runs `ishai agent --new` in its own durable session stored in the active `hconfig` state area.",
  promptGuidelines: [
    "- Use `subagent_spawn` to launch a subagent with a clear `prompt`, optional `role`, and `worktree: true` whenever a subagent will edit files in parallel with you or other subagents (creates an isolated `ishai/subagent-<id>` git branch and worktree).",
    "- Launch independent subagents in parallel, then collect their structured results with `subagent_wait` (which returns `resultText`, `exitCode`, and `worktree` branch/path).",
    "- Use `subagent_status` to check progress or inspect all subagents, and `subagent_steer` to redirect a running subagent mid-call.",
    "- When a worktree subagent finishes and you have reviewed/merged its changes, call `subagent_cleanup` to remove the temporary worktree.",
  ],
} as const;
