# cliai OpenWiki

Welcome to the **cliai** documentation wiki. Every architectural decision, CLI contract, storage format, and plugin extension point is documented here and kept up to date alongside the codebase.

## Pages

| Page | Description |
| --- | --- |
| [Architecture & Monorepo Layout](architecture.md) | Core principles, tech stack, thin-kernel design, and `packages/` workspace layout. |
| [CLI Reference](cli-reference.md) | Command catalog (`cat`, `agent`, `steer`, `format`, `config`, `provider`, `plugin`, `skills`, `prompt`, `agents-md`, `answer`, `mcp`), flags, and I/O contracts. |
| [Configuration, Storage & Sessions](storage-and-sessions.md) | Hybrid `hconfig` layout, fixed `sessionid` + branching `subid` trees, resume-by-default semantics, and filesystem steering queues. |
| [Tools, Prompts, Skills & Question UI](tools-prompts-and-ui.md) | Built-in tools (`read`, `write`, `edit`, `bash`, `cliai`, `ask_question`), permission policies, composable templates, `AGENTS.md`, skills, and TUI question prompts. |
| [Plugin System (`plugish`) & MCP / WebMCP](plugins-and-mcp.md) | Everything-is-a-plugin architecture, hook points, plugin management, standard MCP, and WebMCP (`webmcp.dev`) browser integration. |
| [Roadmap & Phased Delivery](roadmap.md) | Phase 1 (MVP) vs Phase 2 (Plugins) milestones and quality gates. |

## Reference

- [Original Design Notes](../cliaispec.md)
