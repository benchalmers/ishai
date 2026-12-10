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

Standard Model Context Protocol support is packaged as an official plugin:

- **Transports**: Both local **`stdio`** servers and remote **`Streamable HTTP` / `SSE`** servers.
- **Configuration**: Server definitions (command, args, URL, headers, env var references) live in `hconfig` under the plugin's config namespace.
- **Agent integration**: Discovered MCP tools register into `@ishai/core`'s tool registry and participate in the same `hconfig` permission policy as built-in tools.
- **CLI exposure**: `ishai mcp add | remove | list | tools | call` lets users and scripts inspect or invoke MCP servers directly from the shell.

## WebMCP Support (Phase 2 — `@ishai/plugin-webmcp`)

WebMCP ([webmcp.dev](https://webmcp.dev/)) is the W3C/Chrome browser API (`document.modelContext` / `navigator.modelContext`) that lets live web applications expose structured tools directly from the user's authenticated browser session.

- **Architecture**: `@ishai/plugin-webmcp` connects `ishai` to a local browser instance (via Chrome DevTools Protocol / local bridge or companion extension) to discover tools registered by active web pages.
- **Agent integration**: Exposed page tools appear alongside built-in and standard MCP tools in `ishai agent`, inheriting the user's live browser session without requiring separate API keys or brittle DOM scraping.
- **CLI exposure**: `ishai webmcp connect | tools | call` exposes WebMCP discovery and invocation as composable CLI commands.
