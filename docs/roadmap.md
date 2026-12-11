# Roadmap & Phased Delivery

> Back to [Wiki Home](README.md)

`ishai` is delivered in two phases so that Phase 1 provides a complete, durable, daily-driver local CLI suite, while Phase 2 builds cleanly on the `plugish` plugin architecture.

## Phase 1 — Core Local CLI Suite (MVP)

### Milestone 1.1: Monorepo & Kernel Foundation (Implemented)
- `pnpm` workspace setup (`packages/`), TypeScript config, Vitest test runner with >85% coverage thresholds, and `.gitignore`.
- `@ishai/config`: `hconfig` hierarchy resolution, `--config <dir>`, `ishai config` subcommands, and `0600` user secret storage.
- `@ishai/core`: `plugish` plugin kernel, Effect.js-ready contracts, hook registry, agent loop, and externalized message catalog.

### Milestone 1.2: Providers & `ishai cat` (Implemented)
- `@ishai/providers`: Vercel AI SDK registry supporting OpenAI-compatible (including Bifrost proxy), Anthropic, Google, and OpenAI.
- `ishai provider add | remove | list | default`.
- `ishai cat [--provider] [--model] [<filename>]` with stdin support, streaming `stdout`, `stderr` diagnostics, `--quiet`, `--json`, and `--jsonl`.
- `ishai format` for pretty-printing piped text or `--jsonl` event streams.

### Milestone 1.3: Sessions, Branching & Steering (Implemented)
- `@ishai/session`: Append-only JSONL session store inside the `hconfig` state directory.
- Fixed `sessionid` + branching `subid` / `parentSubId` tree, resume-by-default head tracking, `--new`, `--session <id>`, and `--from <subid>`.
- `ishai steer [--session <id>] [--abort] <message>` backed by a filesystem steering queue consumed between LLM steps and tool calls.

### Milestone 1.4: Prompts, `AGENTS.md`, Skills & Tools (Implemented)
- `@ishai/prompts`: Composable template renderer (`{{agents_md}}`, `{{skills}}`, `{{env}}`), hierarchical `AGENTS.md` discovery, and `.agents/skills` support.
- Standalone commands: `ishai prompt render`, `ishai agents-md`, `ishai skills list | generate | on | off | exec`.
- `@ishai/tools`: Built-in `read`, `write`, `edit`, `bash`, `ishai`, and `ask_question` tools with configurable `hconfig` permission policy (`allow` / `ask` / `deny`, `--auto`, `--readonly`).
- `@ishai/ui`: Terminal multiple-choice question UI on `/dev/tty` / `stderr` with *"Let agent decide"* option, plus non-interactive fallback and `ishai answer`.
- `ishai agent` full loop integrating all of the above.
- `ishai plugin add | remove | on | off | list`.

## Phase 2 — Ecosystem & Browser Plugins

### Milestone 2.1: Standard MCP Plugin (`@ishai/plugin-mcp`) (Implemented)
- Connect to local `stdio` and remote `Streamable HTTP` / `SSE` MCP servers configured in `hconfig`.
- Expose MCP tools into `ishai agent` with full permission policy support.
- Standalone commands: `ishai mcp add | remove | list | tools | call`.

### Milestone 2.2: WebMCP Plugin (`@ishai/plugin-webmcp`) (Implemented)
- Integrate with [WebMCP (`webmcp.dev`)](https://webmcp.dev/) (`document.modelContext` / `navigator.modelContext`) via a local Chrome DevTools Protocol (CDP) bridge.
- Discover and invoke structured tools exposed by live authenticated web pages directly from `ishai agent` or `ishai webmcp`.

### Milestone 2.3: Optional Web UI Plugin (`@ishai/plugin-webui`) (Implemented)
- Pluggable HTTP Web UI (deployable locally or on `innsmouth` via `portish` using `PORT`) that overrides the default question UI and provides a visual session tree / branch browser (`ishai webui start`).

## Planned — Token Efficiency & Context Management

Identified from real-world multi-step agent runs (60+ steps) and tracked for future implementation:

1. **Per-run / per-session tool schema filtering (MCP & subagents)**
   - Every LLM turn currently sends all registered tool schemas (including unused MCP server tools and subagent orchestration tools).
   - Add CLI flags (`--no-mcp`, `--mcp <server>`) and/or `ishai mcp enable | disable <server>` toggles, plus optional lazy MCP tool loading so unused tool schemas do not consume prompt tokens on every step.
2. **Tool output caps & older-turn result pruning**
   - Large tool results (15–25 KB file reads, multi-file `codemode` dumps, verbose command output) currently remain verbatim in message history for all subsequent turns, causing quadratic prompt-token growth.
   - Add a sensible default `maxOutputChars` cap on `read`, `bash`, and `codemode` (with truncation notice and line-range hints), and mask/prune large tool results older than the last N turns (e.g., replacing 10+ KB results older than 6 turns with a compact placeholder).
3. **Default `autoCompactChars` threshold**
   - `agent.autoCompactChars` currently defaults to `0` (disabled). Choose and enable a sensible default threshold (e.g., 120k–160k chars) so long sessions automatically compact before context balloons.
4. **Compact `codemode` return formatting**
   - `codemode` currently wraps every result in pretty-printed JSON (`{ "value": "...", "logs": [] }`), adding escaping overhead on multiline strings. Return raw `value` directly when `logs` is empty and `value` is a string.
5. **Reduce redundant post-write re-reads**
   - Return concise confirmation metadata on `write` / `edit` (line count, byte count, or compact diff snippet) so the model does not immediately follow writes with full `read` calls.

## Quality Gates (Every Milestone)

- Tests written before implementation (TDD).
- All unit and integration tests passing.
- Code coverage > 85%.
- OpenWiki documentation updated to reflect any interface or design changes.
- All changes committed cleanly to git.
