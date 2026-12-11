# CLI Reference

> Back to [Wiki Home](README.md)

## Global Flags & Defaults

**Design Principle:** Every command-line option in `ishai` (except `--config`, which selects the config directory itself) can be controlled via `ishai config set <key> <value>` in the [`hconfig`](https://github.com/benchalmers/hconfig) hierarchy. Explicit CLI flags (including `--no-<flag>` negations for booleans) always take precedence over config defaults: **subcommand flag > global flag > `hconfig` value**.

| Global Flag | Config Key | Description |
| --- | --- | --- |
| `--config <dir>` | *(bootstrap)* | Use an ad-hoc `hconfig` directory (config + session state). |
| `--provider <name>` | `defaultProvider` | Override the active provider. |
| `--model <id>` | `defaultModel` | Override the active model. |
| `-q, --quiet` / `--no-quiet` | `cli.quiet` | Suppress diagnostic output on `stderr`. |
| `-v, --verbose` / `--no-verbose` | `cli.verbose` | Emit detailed traces on `stderr`. |
| `-d, --debug` / `--no-debug` | `cli.debug` | Emit timestamped debug logs (config, provider, session, LLM & tool timings) on `stderr`. |
| `-f, --format` / `--no-format` | `cli.format` | Format output on `stdout` (equivalent to piping through `ishai format`). |
| `--yolo` / `--no-yolo` | `tools.yolo` | Allow all tool calls without permission prompts (bypasses workspace sandbox). |
| `--json` / `--no-json` | `cli.json` | Emit a single structured JSON result object on `stdout`. |
| `--jsonl` / `--no-jsonl` | `cli.jsonl` | Stream structured JSONL events on `stdout`. |

## I/O & Streaming Contract ("Curl for AI")

- **`stdout`**: Streams plain assistant text by default (or structured `--json` / `--jsonl`). Kept clean so output can always be redirected or piped (`ishai cat prompt.txt > out.md`).
- **`stderr`**: Receives progress indicators, tool-call summaries, session/subid identifiers, warnings, and errors.
- **Interactive prompts**: Question UIs and tool approval prompts render on `/dev/tty` (falling back to `stderr`) so `stdout` piping is never corrupted.

## Core Commands

### `ishai cat`

Single-turn, stateless prompt execution (no agent loop, no tools).

```sh
ishai cat [--provider <provider>] [--model <model>] [<filename>]
echo "Explain monads in 3 lines" | ishai cat
ishai cat prompt.md | ishai format
```

- Reads from `<filename>` if provided, otherwise from `stdin`.

### `ishai agent`

Initiates or continues a durable, tool-using agent loop.

```sh
ishai agent [options] [<input-or-filename>]
```

| Flag | Config Key | Description |
| --- | --- | --- |
| `--new` / `--no-new` | `agent.newSession` | Start a brand-new session instead of resuming the last used session. |
| `--session <id>` | — | Target a specific `sessionid` (defaults to last used session). |
| `--from <subid>` | — | Branch from a specific interaction point (`subid`) within the session while keeping `sessionid` fixed. |
| `--system <template>` | `prompts.systemTemplate` | Inline system prompt template. |
| `--system-file <path>` | `prompts.systemFile` | Load system prompt template from a file. |
| `--system-raw <text>` | `prompts.systemRaw` | Bypass template expansion and use raw system prompt text. |
| `--auto` / `--no-auto` | `tools.auto` | Auto-approve mutating tool calls for this run. |
| `--yolo` / `--no-yolo` | `tools.yolo` | Allow all tool calls without permission prompts (bypasses workspace sandbox, sensitive commands, and deny rules). |
| `--readonly` / `--no-readonly` | `tools.readonly` | Restrict tools to read-only operations. |
| `--autonomous` / `--no-autonomous` | `agent.autonomous` | Non-interactive mode: auto-selects *"Let agent decide"* on agent questions. |
| `--webui` / `--no-webui` | `webui.enabled` | Opt-in: start an inline Web UI server for answering agent questions in the browser (off by default). |
| `--webui-port <port>` | `webui.port` | Port for the inline `--webui` server (defaults to an ephemeral port). |
| `--codemode` / `--no-codemode` | `codemode.enabled` | Enable or disable Code Mode (`codemode` tool + `{{codemode}}` system prompt instructions; enabled by default). |
| `--subagents` / `--no-subagents` | `subagents.enabled` | Enable or disable subagent delegation tools (`subagent_*`) and `{{subagents}}` system prompt instructions (enabled by default). |
| `--attach <file>` | — | Attach a file (image, PDF, or text) to the prompt; repeatable (supported on `cat` and `agent`). |
| `--max-steps <n>` | `agent.maxSteps` | Maximum agent loop steps (default `20`). |
| `--verify-completion` / `--no-verify-completion` | `agent.verifyCompletion` | Check whether the original goal is complete before ending a turn, continuing automatically if incomplete and unblocked (enabled by default). |
| `--max-continuations <n>` | `agent.maxContinuations` | Maximum consecutive automatic continuations when the goal is incomplete (default `3`). |
| `--timeout <ms>` | `agent.timeoutMs` | Per-request LLM timeout in milliseconds (supported on `cat` and `agent`). |
| `--retries <n>` | `agent.retries` | Retry count on transient 429/5xx errors; fails fast on 401/403/400 (supported on `cat` and `agent`). |

- Accepts input from a string argument, a file path, or `stdin`.
- Logs all turns, tool calls, and outputs to the session's JSONL log inside the `hconfig` state area.

### `ishai steer`

Injects guidance into a currently running `ishai agent` session.

```sh
ishai steer [--session <id>] [--abort] <message>
echo "Skip the refactor and just fix the bug" | ishai steer
```

- Appends a steering message to the session's filesystem steering queue.
- `--abort` writes an abort signal so the running agent cancels its current in-flight LLM stream immediately and re-prompts with the steering message.

### `ishai format`

Pretty-prints piped output from `ishai cat` or `ishai agent` (plain markdown or `--jsonl` event streams) for human reading in a terminal.

```sh
ishai agent --jsonl "audit this repo" | ishai format
ishai cat notes.md | ishai format
```

### `ishai answer`

Answers a pending multiple-choice question for a paused headless/non-interactive session.

```sh
ishai answer [--session <id>] <choice-index-or-value>
ishai answer [--session <id>] --decide
```

## Configuration & Management Commands

### `ishai config`

Inspect and mutate `hconfig` settings.

```sh
ishai config get <key>
ishai config set <key> <value>
ishai config unset <key>
ishai config list
ishai config path
```

### `ishai provider`

Manage Vercel AI SDK provider definitions and credentials.

```sh
ishai provider add <name> --type <openai-compat|anthropic|google|openai> [--base-url <url>] [--api-key <key-or-env:VAR>] [--default-model <model>]
ishai provider remove <name>
ishai provider list
ishai provider default <name> [--model <model>]
```

### `ishai plugin`

Install, toggle, and inspect `plugish` plugins stored in `hconfig`.

```sh
ishai plugin add <npm-pkg-or-local-path>
ishai plugin remove <name>
ishai plugin on <name>
ishai plugin off <name>
ishai plugin list
```

## Composable Prompt, `AGENTS.md` & Skills Commands

Every internal building block is exposed as a standalone Unix tool:

```sh
# Render the assembled system prompt (useful for debugging or piping)
ishai prompt render [--session <id>] [--template <path>]

# Discover and emit merged AGENTS.md instructions for the current directory
ishai agents-md [--cwd <dir>]

# Skills management & execution
ishai skills list [--session <id>]
ishai skills generate [--session <id>]        # Emit system prompt fragment (headers for enabled, full body for 'on')
ishai skills enable <skill> [<session>]       # Enable a skill (discoverable, header in prompt)
ishai skills disable <skill> [<session>]      # Disable a skill (hidden from discovery and prompt)
ishai skills on <skill> [<session>]           # Turn a skill ON (full SKILL.md + subfolder/script access; cleared on compact)
ishai skills off <skill> [<session>]          # Turn a skill OFF (back to header-only when enabled)
ishai skills exec <skill> <script> [args...]  # Run a script provided by a skill
```

## Phase 2 Commands (Plugins)

```sh
# Standard MCP plugin (@ishai/plugin-mcp)
ishai mcp add <name> --stdio "<cmd>" | --http <url> [--description "<text>"]
ishai mcp enable <name>                       # Enable an MCP server (header in {{mcp}} prompt, lazy)
ishai mcp disable <name>                      # Disable an MCP server
ishai mcp on <name> [<session>]               # Turn an MCP server ON (connect & load tools; cleared on compact)
ishai mcp off <name> [<session>]              # Turn an MCP server OFF (back to lazy header-only)
ishai mcp login <name> [--token <tok> | --token-stdin | --scope <scope> --no-open]
ishai mcp logout <name>
ishai mcp remove <name>
ishai mcp list
ishai mcp tools [<server>]
ishai mcp call <server> <tool> [--args '<json>']

# WebMCP plugin (@ishai/plugin-webmcp)
ishai webmcp connect [--cdp <url>]
ishai webmcp tools
ishai webmcp call <tool> [--args '<json>']

# Optional Web UI plugin (@ishai/plugin-webui — off by default)
ishai webui start [--host <host>] [--port <port>]

# Code Mode prompt inspection & standalone execution
ishai codemode prompt
ishai codemode exec [code-or-file] [--auto] [--yolo] [--readonly]

# Subagents (background sessions + optional git worktrees)
ishai subagent spawn <prompt> [--role <role>] [--worktree] [--auto] [--yolo]
ishai subagent list [--json]
ishai subagent status <id>
ishai subagent wait <id> [--timeout <ms>]
ishai subagent steer <id> <message> [--abort]
ishai subagent cleanup <id>
ishai subagent prompt

# Session inspection, compaction, and shell completions
ishai session list [--json]
ishai session show [id] [--json]
ishai session tree [id]
ishai session export [id]
ishai session delete <id>
ishai compact [--session <id>] [--from <subid>] [--json]
ishai completion <bash|zsh|pwsh>
```
