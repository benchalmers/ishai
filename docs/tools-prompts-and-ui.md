# Tools, Prompts, Skills & Question UI

> Back to [Wiki Home](README.md)

## Built-in Tools (`@ishai/tools`)

All built-in tools are registered through the `plugish` tool hook so plugins can add, wrap, or override them.

| Tool | Category | Purpose |
| --- | --- | --- |
| `read` | Read-only | Read file contents (with optional line ranges). |
| `glob` | Read-only | Cross-platform glob file discovery inside the workspace (supports `**`, `*`, `?`, and `{a,b,c}` brace expansion). |
| `grep` | Read-only | Cross-platform regex content search returning `file:line: text` (supports basename and brace `include` filters such as `*.tsx` or `*.{ts,tsx}`). |
| `web_fetch` | Read-only | Fetch HTTP/HTTPS URLs and strip HTML to readable text/Markdown. |
| `write` | Mutating | Create or overwrite files. |
| `edit` | Mutating | Targeted text replacement inside existing files. |
| `bash` | Mutating | Execute shell commands with captured stdout/stderr and exit code (configurable via `tools.shell`; explicitly declares active OS shell and `cwd` behavior). |
| `ishai` | Orchestration | Invoke `ishai` subcommands or spawn isolated/branched sub-agent runs (`ishai agent --new` / `--from`) inheriting `--config` and lineage metadata. |
| `ask_question` | Interactive | Present a structured multiple-choice question to the user (with a built-in *"Let agent decide"* option). |
| `skill_on` | Read-only | Turn an enabled skill **on** for the current session (until compaction), returning its full `SKILL.md` body, directory path, and file/script list while unlocking subfolder read and script execution access. |
| `codemode` | Orchestration | Execute an async JavaScript snippet in an `acorn`-validated `node:vm` sandbox with async `tools.*` bindings returning `Promise<string>` and optional per-call `timeoutMs` (each call still enforced by workspace sandbox & policy). |
| `subagent_*` | Orchestration | Delegate parallel background `ishai agent --new` subagents (`subagent_spawn`, `subagent_status`, `subagent_wait`, `subagent_steer`, `subagent_cleanup`) with optional isolated git worktrees (`worktree: true`). |

### Tool Permission Policy & Workspace Sandbox

Permissions are configured in `hconfig` and evaluated before every tool call:

- **Workspace-aware sandbox (enabled by default, `tools.workspaceSandbox: true`)**:
  - `read`: `allow`
  - `write` / `edit`: automatically `allow` when the target path resolves inside `pwd` (`cwd`); `ask` when targeting paths outside `pwd`.
  - `bash`: automatically `allow` for commands operating inside `pwd` (including general web access like `curl` / `https://...`); `ask` for sensitive commands (`tools.sensitiveCommands`, defaulting to `ssh`, `scp`, `sftp`, `rsync`, `sudo`, `su`, `doas`, `runas`) or paths escaping `pwd` (`..`, `~`, `$HOME`, external absolute paths).
- **CLI overrides**:
  - `--yolo`: Allows **all** tool calls without prompts (bypasses workspace sandbox, sensitive commands, and deny rules).
  - `--auto`: Auto-approves all non-denied tools for the invocation.
  - `--readonly`: Denies all mutating tools for the invocation.
- **Non-interactive fallback**: When `stdin`/`/dev/tty` is unavailable and a tool evaluates to `ask`, it safely denies unless `--auto` or `--yolo` is passed.

## Composable Prompt Templates (`@ishai/prompts`)

`ishai agent` constructs its system prompt from a configurable template stored in `hconfig` (overridable via `--system`, `--system-file`, or bypassed entirely with `--system-raw`).

### Template Variables

| Placeholder | Source |
| --- | --- |
| `{{agents_md}}` | Hierarchically discovered `AGENTS.md` files (from `~/.agents/AGENTS.md` down through parent directories to `cwd`). |
| `{{skills}}` | Output of the active skills generator (identical to `ishai skills generate`). |
| `{{codemode}}` | Code Mode system prompt instructions and `tools.*` API reference (identical to `ishai codemode prompt`). |
| `{{subagents}}` | Subagent delegation instructions (`subagent_spawn`, `subagent_wait`, git worktrees; identical to `ishai subagent prompt`). |
| `{{env}}` | Runtime environment metadata (OS, shell, working directory, date). |
| `{{custom.*}}` | User-defined or plugin-provided template variables from `hconfig` / `plugish`. |

Each component can be run standalone for inspection or Unix piping:
- `ishai agents-md`
- `ishai skills generate`
- `ishai prompt render`

## `.agents/` Folder & Skills Support

`ishai` follows the `.agents/` convention and distinguishes between a skill being **enabled** and being **on**:

- **Discovery**: Discovers `AGENTS.md` files from `~/.agents/AGENTS.md` and project ancestors up to `cwd`, and discovers skills from `~/.agents/skills/` and `<project>/.agents/skills/` (each skill containing a `SKILL.md` and optional subfolders/scripts).
- **Enabled (default for discovered skills)**:
  - Discoverable by `ishai` and listed in the `{{skills}}` prompt using **header metadata only** (`name` and `description` from `SKILL.md` frontmatter).
  - Controlled via `ishai skills enable | disable <skill> [<session>]` or `skills.enabled` / `skills.disabled` in `hconfig`.
- **On (off by default)**:
  - Includes the **entire `SKILL.md` body** in `{{skills}}`, and unlocks **reading subfolders** and **executing bundled scripts** inside the skill directory (even when the skill lives outside `cwd`, e.g. under `~/.agents/skills/`).
  - Turned **on** for the current session (until the session is compacted/compressed) in three ways:
    1. The agent calls the built-in `skill_on` tool with `{ name }`.
    2. The user starts an `ishai agent` prompt with `/<skill-name>` (e.g. `ishai agent "/audit check auth.ts"`).
    3. Explicitly via `ishai skills on <skill> [<session>]` (or `skills.on` in `hconfig`).
  - Automatically cleared back to header-only when the session is compacted (`ishai compact` or auto-compaction).
- **Skill script execution**: `ishai skills exec <skill> <script> [args...]` runs bundled skill scripts standalone.

## Interactive Multiple-Choice Question UI (`@ishai/ui`)

When the agent calls `ask_question`, it supplies a question prompt and a list of options (optionally recommending one).

### Behavior by Mode

1. **Interactive TTY (default)**:
   - Renders a terminal multiple-choice selector directly on `/dev/tty` (or `stderr`), leaving `stdout` untouched for piping.
   - Always includes a built-in **"Let agent make its own best decision"** option (plus an optional free-text "Other" input).
   - If the user chooses *"Let agent decide"*, the tool returns an explicit instruction telling the agent to pick the best option, record its rationale, and proceed.
2. **Non-interactive / Headless (`--autonomous` or no TTY)**:
   - Configurable in `hconfig` to either:
     - **Auto-decide**: Immediately returns *"Let agent make its own best decision"*, or
     - **Pause & exit**: Persists the pending question to the session state and exits with a dedicated exit code so the user (or a script/UI) can answer later via `ishai answer <choice | --decide>`.
3. **Pluggable UI**:
   - The question UI is registered via a `plugish` hook (`ui:askQuestion`), allowing a Phase 2 Web UI plugin (e.g., React/Vite on `innsmouth` via `portish`) to replace the terminal selector seamlessly.
