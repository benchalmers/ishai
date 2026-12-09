# cliai — Agent CLI Suite

**`cliai`** is a simple, durable, composable command-line AI agent suite — *"curl for AI agents"*.

- **Zero external state**: Everything lives in an [`hconfig`](https://github.com/benchalmers/hconfig) directory (config hierarchy + append-only session/steering state).
- **Composable Unix UX**: Plain text streams to `stdout`, metadata and traces go to `stderr`, structured `--json` / `--jsonl` modes enable piping, and `cliai format` renders human-friendly terminal output.
- **Extensible by default**: Built as a thin core kernel powered by [`plugish`](https://github.com/benchalmers/plugish), where built-in tools, providers, formatters, skills, question UIs, MCP/WebMCP, and CLI subcommands can all be extended or overridden by plugins.

## Documentation (OpenWiki)

Full documentation lives in the [OpenWiki](docs/README.md):

- [Wiki Home](docs/README.md)
- [Architecture & Monorepo Layout](docs/architecture.md)
- [CLI Reference](docs/cli-reference.md)
- [Configuration, Storage & Sessions](docs/storage-and-sessions.md)
- [Tools, Prompts, Skills & Question UI](docs/tools-prompts-and-ui.md)
- [Plugin System (`plugish`) & MCP / WebMCP](docs/plugins-and-mcp.md)
- [Roadmap & Phased Delivery](docs/roadmap.md)

Original design notes are preserved in [cliaispec.md](cliaispec.md).

## Development

```sh
pnpm install
pnpm build
pnpm test
pnpm test:coverage
pnpm typecheck
```

