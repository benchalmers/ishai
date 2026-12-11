export const CODEMODE_MESSAGES = {
  toolDescription:
    "Execute an async JavaScript snippet in a sandboxed VM with access to all registered tools via `await tools.<name>(args)`. Prefer this when chaining multiple tool calls, looping over files, or filtering large outputs.",
  syntaxError: (detail: string): string => `Syntax error in codemode snippet: ${detail}`,
  forbiddenIdentifier: (name: string): string =>
    `Forbidden identifier "${name}" is not allowed in codemode.`,
  forbiddenDynamicImport: "Dynamic import() is not allowed in codemode.",
  timeoutError: (ms: number): string => `Codemode execution timed out after ${ms}ms.`,
  promptHeading: "## Code Mode (`codemode` tool)",
  promptIntro:
    "You have access to the `codemode` tool, which runs an async JavaScript snippet in a sandboxed VM where every active tool is callable as an async function on the `tools` object.",
  promptGuidelines: [
    "- Prefer `codemode` when chaining multiple tool calls, batch-reading/filtering files, or transforming data before returning a concise result.",
    "- Every `tools.<name>(args)` call returns `Promise<string>` (plain text, not an object or array). For example, `tools.read(...)` returns file text directly, and `tools.glob(...)` / `tools.grep(...)` return newline-delimited strings (use `.split(\"\\n\").filter(Boolean)` for an array).",
    "- Do not wrap a single `bash` call inside `codemode` — call the `bash` tool directly instead.",
    "- Pass `timeoutMs` on the `codemode` tool call if your script runs slow commands (defaults to 30000ms).",
    "- Write the body of an async function (top-level `await` and `return` are supported; `console.log(...)` output is also captured).",
    "- All `tools.*` calls remain subject to the active workspace sandbox and permission policy.",
    "- Direct access to `process`, `require`, `eval`, `Function`, `globalThis`, or dynamic `import()` is blocked; use `tools.*` instead.",
  ],
} as const;
