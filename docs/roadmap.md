# Roadmap & Phased Delivery

> Back to [Wiki Home](README.md)

`cliai` is delivered in two phases so that Phase 1 provides a complete, durable, daily-driver local CLI suite, while Phase 2 builds cleanly on the `plugish` plugin architecture.

## Phase 1 — Core Local CLI Suite (MVP)

### Milestone 1.1: Monorepo & Kernel Foundation (Implemented)
- `pnpm` workspace setup (`packages/`), TypeScript config, Vitest test runner with >85% coverage thresholds, and `.gitignore`.
- `@cliai/config`: `hconfig` hierarchy resolution, `--config <dir>`, `cliai config` subcommands, and `0600` user secret storage.
- `@cliai/core`: `plugish` plugin kernel, Effect.js-ready contracts, hook registry, agent loop, and externalized message catalog.

### Milestone 1.2: Providers & `cliai cat` (Implemented)
- `@cliai/providers`: Vercel AI SDK registry supporting OpenAI-compatible (including Bifrost proxy), Anthropic, Google, and OpenAI.
- `cliai provider add | remove | list | default`.
- `cliai cat [--provider] [--model] [<filename>]` with stdin support, streaming `stdout`, `stderr` diagnostics, `--quiet`, `--json`, and `--jsonl`.
- `cliai format` for pretty-printing piped text or `--jsonl` event streams.

### Milestone 1.3: Sessions, Branching & Steering (Implemented)
- `@cliai/session`: Append-only JSONL session store inside the `hconfig` state directory.
- Fixed `sessionid` + branching `subid` / `parentSubId` tree, resume-by-default head tracking, `--new`, `--session <id>`, and `--from <subid>`.
- `cliai steer [--session <id>] [--abort] <message>` backed by a filesystem steering queue consumed between LLM steps and tool calls.

### Milestone 1.4: Prompts, `AGENTS.md`, Skills & Tools (Implemented)
- `@cliai/prompts`: Composable template renderer (`{{agents_md}}`, `{{skills}}`, `{{env}}`), hierarchical `AGENTS.md` discovery, and `.agents/skills` support.
- Standalone commands: `cliai prompt render`, `cliai agents-md`, `cliai skills list | generate | on | off | exec`.
- `@cliai/tools`: Built-in `read`, `write`, `edit`, `bash`, `cliai`, and `ask_question` tools with configurable `hconfig` permission policy (`allow` / `ask` / `deny`, `--auto`, `--readonly`).
- `@cliai/ui`: Terminal multiple-choice question UI on `/dev/tty` / `stderr` with *"Let agent decide"* option, plus non-interactive fallback and `cliai answer`.
- `cliai agent` full loop integrating all of the above.
- `cliai plugin add | remove | on | off | list`.

## Phase 2 — Ecosystem & Browser Plugins

### Milestone 2.1: Standard MCP Plugin (`@cliai/plugin-mcp`) (Implemented)
- Connect to local `stdio` and remote `Streamable HTTP` / `SSE` MCP servers configured in `hconfig`.
- Expose MCP tools into `cliai agent` with full permission policy support.
- Standalone commands: `cliai mcp add | remove | list | tools | call`.

### Milestone 2.2: WebMCP Plugin (`@cliai/plugin-webmcp`) (Implemented)
- Integrate with [WebMCP (`webmcp.dev`)](https://webmcp.dev/) (`document.modelContext` / `navigator.modelContext`) via a local Chrome DevTools Protocol (CDP) bridge.
- Discover and invoke structured tools exposed by live authenticated web pages directly from `cliai agent` or `cliai webmcp`.

### Milestone 2.3: Optional Web UI Plugin (`@cliai/plugin-webui`) (Implemented)
- Pluggable HTTP Web UI (deployable locally or on `innsmouth` via `portish` using `PORT`) that overrides the default question UI and provides a visual session tree / branch browser (`cliai webui start`).

## Quality Gates (Every Milestone)

- Tests written before implementation (TDD).
- All unit and integration tests passing.
- Code coverage > 85%.
- OpenWiki documentation updated to reflect any interface or design changes.
- All changes committed cleanly to git.
