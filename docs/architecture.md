# Architecture & Monorepo Layout

> Back to [Wiki Home](README.md)

## Design Philosophy

1. **Curl for AI Agents**: Every command is a small, predictable, pipe-friendly Unix tool. Text streams cleanly to `stdout`; progress, tool calls, and session IDs go to `stderr`.
2. **Zero Hidden State**: All configuration, provider settings, plugin toggles, session transcripts, branch trees, and steering queues live inside a single [`hconfig`](https://github.com/benchalmers/hconfig) directory (overridable via `--config <dir>`). No external database or mandatory background daemon.
3. **Thin Core + Everything-is-a-Plugin**: Core functionality (providers, tools, prompt assembly, formatters, question UI, skills, MCP/WebMCP, and CLI subcommands) registers through [`plugish`](https://github.com/benchalmers/plugish) hooks so user plugins can extend or override almost any behavior.
4. **Composable Primitives**: Features used internally by `ishai agent` (such as skill prompt generation, `AGENTS.md` discovery, template rendering, and output formatting) are also exposed as standalone CLI subcommands.

## Tech Stack & Engineering Standards

- **Runtime & Package Manager**: Node.js, TypeScript, `pnpm` workspaces
- **CLI Framework**: Commander.js
- **LLM Layer**: Vercel AI SDK (`ai` + provider adapters)
- **Functional & Effectful Core**: Effect.js, Zod for schema validation, pure arrow functions, immutable data structures, composition & dependency injection (avoiding classes where possible)
- **Configuration & Plugins**: [`hconfig`](https://github.com/benchalmers/hconfig) and [`plugish`](https://github.com/benchalmers/plugish)
- **Internationalization / Text Separation**: All user-facing strings (CLI help text, prompts, TUI labels, error messages) are separated from code into message modules rather than inlined.
- **Testing & Quality**: TDD workflow (write failing tests first), >85% code coverage across packages, all tests passing before commits.

## System Overview

```mermaid
flowchart TD
    CLI["ishai CLI (Commander.js)"] --> Kernel["@ishai/core Kernel (Effect.js + plugish)"]
    Kernel --> Config["hconfig Hierarchy + State Dir"]
    Kernel --> Providers["Provider Registry (Vercel AI SDK)"]
    Kernel --> Sessions["Session Tree Store (JSONL + subid DAG)"]
    Kernel --> Steer["Filesystem Steering Queue"]
    Kernel --> Prompts["Prompt Templates + AGENTS.md + Skills"]
    Kernel --> Tools["Tool Engine + Policy Evaluator"]
    Kernel --> UI["Question UI Adapter (TUI / Pluggable)"]
    Kernel --> Plugins["User & Phase-2 Plugins (MCP, WebMCP, Web UI)"]
```

## Monorepo Layout (`packages/`)

All source code lives under `packages/`:

```text
ishai/
├── docs/                         # OpenWiki documentation
├── packages/
│   ├── core/                     # @ishai/core: Effect services, plugish kernel, schemas, agent loop
│   ├── config/                   # @ishai/config: hconfig integration, schema defaults, secret handling
│   ├── session/                  # @ishai/session: sessionid/subid DAG store, JSONL logs, steering queue
│   ├── providers/                # @ishai/providers: Vercel AI SDK registry & provider adapters
│   ├── tools/                    # @ishai/tools: built-in tools (read, write, edit, bash, ishai, ask_question) + policy
│   ├── prompts/                  # @ishai/prompts: template engine, AGENTS.md discovery, skills loader/runner
│   ├── ui/                       # @ishai/ui: terminal question TUI (/dev/tty) & ishai format renderer
│   ├── cli/                      # @ishai/cli: Commander.js entry point & built-in command plugins
│   ├── plugin-mcp/               # (Phase 2) @ishai/plugin-mcp: stdio & Streamable HTTP/SSE MCP client
│   └── plugin-webmcp/            # (Phase 2) @ishai/plugin-webmcp: webmcp.dev browser bridge
├── cliaispec.md                  # Original design notes
├── package.json
├── pnpm-workspace.yaml
└── tsconfig.base.json
```

### Package Dependency Direction

- `@ishai/core` defines shared domain types, Zod schemas, `plugish` hook contracts, and the agent loop orchestration.
- `@ishai/config`, `@ishai/session`, `@ishai/providers`, `@ishai/tools`, `@ishai/prompts`, and `@ishai/ui` implement core capabilities as composable modules / built-in plugins against `@ishai/core` contracts.
- `@ishai/cli` wires the default plugin set, loads user plugins from `hconfig`, and dispatches CLI commands.
- Phase 2 packages (`@ishai/plugin-mcp`, `@ishai/plugin-webmcp`, etc.) depend only on `@ishai/core` plugin APIs.

## Related Pages

- [CLI Reference](cli-reference.md)
- [Configuration, Storage & Sessions](storage-and-sessions.md)
- [Plugin System (`plugish`) & MCP / WebMCP](plugins-and-mcp.md)
