# CLI Reference

> Back to [Wiki Home](README.md)

## Global Flags & Defaults

Every `cliai` command resolves omitted flags from the [`hconfig`](https://github.com/benchalmers/hconfig) hierarchy and built-in defaults.

| Global Flag | Description |
| --- | --- |
| `--config <dir>` | Use an ad-hoc `hconfig` directory (config + session state). |
| `--provider <name>` | Override the active provider. |
| `--model <id>` | Override the active model. |
| `-q, --quiet` | Suppress diagnostic output on `stderr`. |
| `-v, --verbose` | Emit detailed traces on `stderr`. |
| `-d, --debug` | Emit timestamped debug logs (config, provider, session, LLM & tool timings) on `stderr`. |
| `-f, --format` | Format output on `stdout` (equivalent to piping through `cliai format`). |
| `--json` | Emit a single structured JSON result object on `stdout`. |
| `--jsonl` | Stream structured JSONL events on `stdout`. |

## I/O & Streaming Contract ("Curl for AI")

- **`stdout`**: Streams plain assistant text by default (or structured `--json` / `--jsonl`). Kept clean so output can always be redirected or piped (`cliai cat prompt.txt > out.md`).
- **`stderr`**: Receives progress indicators, tool-call summaries, session/subid identifiers, warnings, and errors.
- **Interactive prompts**: Question UIs and tool approval prompts render on `/dev/tty` (falling back to `stderr`) so `stdout` piping is never corrupted.

## Core Commands

### `cliai cat`

Single-turn, stateless prompt execution (no agent loop, no tools).

```sh
cliai cat [--provider <provider>] [--model <model>] [<filename>]
echo "Explain monads in 3 lines" | cliai cat
cliai cat prompt.md | cliai format
```

- Reads from `<filename>` if provided, otherwise from `stdin`.

### `cliai agent`

Initiates or continues a durable, tool-using agent loop.

```sh
cliai agent [options] [<input-or-filename>]
```

| Flag | Description |
| --- | --- |
| `--new` | Start a brand-new session instead of resuming the last used session. |
| `--session <id>` | Target a specific `sessionid` (defaults to last used session). |
| `--from <subid>` | Branch from a specific interaction point (`subid`) within the session while keeping `sessionid` fixed. |
| `--system <template>` | Inline system prompt template. |
| `--system-file <path>` | Load system prompt template from a file. |
| `--system-raw <text>` | Bypass template expansion and use raw system prompt text. |
| `--auto` | Auto-approve mutating tool calls for this run. |
| `--yolo` | Allow all tool calls without permission prompts (bypasses workspace sandbox, sensitive commands, and deny rules). |
| `--readonly` | Restrict tools to read-only operations. |
| `--autonomous` | Non-interactive mode: auto-selects *"Let agent decide"* on agent questions. |
| `--webui` | Opt-in: start an inline Web UI server for answering agent questions in the browser (off by default). |
| `--webui-port <port>` | Port for the inline `--webui` server (defaults to an ephemeral port). |
| `--codemode` / `--no-codemode` | Enable or disable Code Mode (`codemode` tool + `{{codemode}}` system prompt instructions; enabled by default). |
| `--subagents` / `--no-subagents` | Enable or disable subagent delegation tools (`subagent_*`) and `{{subagents}}` system prompt instructions (enabled by default). |
| `--attach <file>` | Attach a file (image, PDF, or text) to the prompt; repeatable (supported on `cat` and `agent`). |
| `--max-steps <n>` | Maximum agent loop steps (default `20` or `agent.maxSteps` in `hconfig`). |
| `--timeout <ms>` | Per-request LLM timeout in milliseconds (supported on `cat` and `agent`). |
| `--retries <n>` | Retry count on transient 429/5xx errors; fails fast on 401/403/400 (supported on `cat` and `agent`). |

- Accepts input from a string argument, a file path, or `stdin`.
- Logs all turns, tool calls, and outputs to the session's JSONL log inside the `hconfig` state area.

### `cliai steer`

Injects guidance into a currently running `cliai agent` session.

```sh
cliai steer [--session <id>] [--abort] <message>
echo "Skip the refactor and just fix the bug" | cliai steer
```

- Appends a steering message to the session's filesystem steering queue.
- `--abort` writes an abort signal so the running agent cancels its current in-flight LLM stream immediately and re-prompts with the steering message.

### `cliai format`

Pretty-prints piped output from `cliai cat` or `cliai agent` (plain markdown or `--jsonl` event streams) for human reading in a terminal.

```sh
cliai agent --jsonl "audit this repo" | cliai format
cliai cat notes.md | cliai format
```

### `cliai answer`

Answers a pending multiple-choice question for a paused headless/non-interactive session.

```sh
cliai answer [--session <id>] <choice-index-or-value>
cliai answer [--session <id>] --decide
```

## Configuration & Management Commands

### `cliai config`

Inspect and mutate `hconfig` settings.

```sh
cliai config get <key>
cliai config set <key> <value>
cliai config unset <key>
cliai config list
cliai config path
```

### `cliai provider`

Manage Vercel AI SDK provider definitions and credentials.

```sh
cliai provider add <name> --type <openai-compat|anthropic|google|openai> [--base-url <url>] [--api-key <key-or-env:VAR>] [--default-model <model>]
cliai provider remove <name>
cliai provider list
cliai provider default <name> [--model <model>]
```

### `cliai plugin`

Install, toggle, and inspect `plugish` plugins stored in `hconfig`.

```sh
cliai plugin add <npm-pkg-or-local-path>
cliai plugin remove <name>
cliai plugin on <name>
cliai plugin off <name>
cliai plugin list
```

## Composable Prompt, `AGENTS.md` & Skills Commands

Every internal building block is exposed as a standalone Unix tool:

```sh
# Render the assembled system prompt (useful for debugging or piping)
cliai prompt render [--session <id>] [--template <path>]

# Discover and emit merged AGENTS.md instructions for the current directory
cliai agents-md [--cwd <dir>]

# Skills management & execution
cliai skills list [--session <id>]
cliai skills generate [--session <id>]        # Emit system prompt fragment for active skills
cliai skills on <skill> [<session>]           # Enable a skill for a session (or globally)
cliai skills off <skill> [<session>]          # Disable a skill for a session (or globally)
cliai skills exec <skill> <script> [args...]  # Run a script provided by a skill
```

## Phase 2 Commands (Plugins)

```sh
# Standard MCP plugin (@cliai/plugin-mcp)
cliai mcp add <name> --stdio "<cmd>" | --http <url>
cliai mcp remove <name>
cliai mcp list
cliai mcp tools [<server>]
cliai mcp call <server> <tool> [--args '<json>']

# WebMCP plugin (@cliai/plugin-webmcp)
cliai webmcp connect [--cdp <url>]
cliai webmcp tools
cliai webmcp call <tool> [--args '<json>']

# Optional Web UI plugin (@cliai/plugin-webui — off by default)
cliai webui start [--host <host>] [--port <port>]

# Code Mode prompt inspection & standalone execution
cliai codemode prompt
cliai codemode exec [code-or-file] [--auto] [--yolo] [--readonly]

# Subagents (background sessions + optional git worktrees)
cliai subagent spawn <prompt> [--role <role>] [--worktree] [--auto] [--yolo]
cliai subagent list [--json]
cliai subagent status <id>
cliai subagent wait <id> [--timeout <ms>]
cliai subagent steer <id> <message> [--abort]
cliai subagent cleanup <id>
cliai subagent prompt

# Session inspection, compaction, and shell completions
cliai session list [--json]
cliai session show [id] [--json]
cliai session tree [id]
cliai session export [id]
cliai session delete <id>
cliai compact [--session <id>] [--from <subid>] [--json]
cliai completion <bash|zsh|pwsh>
```
