# Plugin System (`plugish`) & MCP / WebMCP

> Back to [Wiki Home](README.md)

## Everything-is-a-Plugin (`plugish`)

`ishai` is designed as a thin kernel around [`plugish`](https://github.com/benchalmers/plugish). Built-in features register through the exact same extension hooks as third-party and user plugins, making it possible to extend, wrap, or completely replace almost any part of the system.

### Plugin Hook Surface

| Extension Area | What Plugins Can Do |
| --- | --- |
| **CLI Commands** | Register new subcommands or override existing ones. |
| **Providers** | Add custom LLM adapters, proxy middleware, or auth strategies. |
| **Tools** | Register new tools, wrap existing tools, or customize permission evaluation. |
| **Prompt Pipeline** | Add template variables, inject/modify system prompt sections, or override `AGENTS.md` / skills loaders. |
| **Agent Lifecycle** | Hook `beforeTurn`, `beforeLlmCall`, `afterLlmCall`, `beforeToolCall`, `afterToolCall`, `onSteer`, and `afterTurn`. |
| **Question UI** | Replace the default terminal multiple-choice prompt (e.g., with a Web UI or notification bridge). |
| **Formatters** | Register custom `ishai format` renderers for plain text or `--jsonl` event streams. |
| **Session Storage** | Intercept or replicate session events (e.g., syncing transcripts or emitting telemetry). |

### Plugin Lifecycle & Configuration

Plugins are stored and toggled in `hconfig` via `ishai plugin`:

```sh
ishai plugin add @ishai/plugin-mcp
ishai plugin add ./my-local-plugin
ishai plugin off @ishai/plugin-mcp
ishai plugin on @ishai/plugin-mcp
ishai plugin remove @ishai/plugin-mcp
ishai plugin list
```

- Supports both npm package specifiers and local filesystem paths.
- Built-in plugins can also be disabled or overridden in `hconfig` by name.

---

## MCP Support (Phase 2 — `@ishai/plugin-mcp`)

Standard Model Context Protocol support is packaged as an official plugin and follows the same **`enabled` vs `on`** lazy lifecycle as skills:

- **Transports**: Both local **`stdio`** servers and remote **`Streamable HTTP` / `SSE`** servers (with OAuth 2.1 PKCE login + automatic token refresh).
- **Enabled (default when added)**: Listed in the lightweight `{{mcp}}` prompt section by name + optional `description` (`--description`). No connection is opened at startup and no `mcp:<server>:*` tool schemas are sent to the LLM until turned **on**.
- **On (off by default)**: Lazily connects to the server, fetches its tools, and dynamically registers `mcp:<server>:<tool>` into `@ishai/core`'s tool registry (subject to `hconfig` permission policy).
  - Turned **on** for the current session (until compaction) via the built-in `mcp_on` tool, a leading `/mcp:<server>` (or `/<server>`) prompt prefix, `ishai mcp on <server> [session]`, or `mcp.on` in `hconfig`.
  - Automatically cleared back to header-only when the session is compacted (`ishai compact` or auto-compaction).
- **CLI exposure**: `ishai mcp add | remove | enable | disable | on | off | login | logout | list | tools | call`.

## WebMCP Support (Phase 2 — `@ishai/plugin-webmcp`)

WebMCP ([webmcp.dev](https://webmcp.dev/)) is the W3C/Chrome browser API (`document.modelContext` / `navigator.modelContext`) that lets live web applications expose structured tools directly from the user's authenticated browser session.

- **Architecture**: `@ishai/plugin-webmcp` connects `ishai` to a local browser instance (via Chrome DevTools Protocol / local bridge or companion extension) to discover tools registered by active web pages.
- **Agent integration**: Exposed page tools appear alongside built-in and standard MCP tools in `ishai agent`, inheriting the user's live browser session without requiring separate API keys or brittle DOM scraping.
- **CLI exposure**: `ishai webmcp connect | tools | call` exposes WebMCP discovery and invocation as composable CLI commands.
