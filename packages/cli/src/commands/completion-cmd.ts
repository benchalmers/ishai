import type { Command } from "commander";
import type { CliRuntimeDeps } from "../types.js";

const SUBCOMMANDS = [
  "cat",
  "agent",
  "steer",
  "format",
  "answer",
  "compact",
  "session",
  "config",
  "provider",
  "plugin",
  "prompt",
  "agents-md",
  "skills",
  "codemode",
  "subagent",
  "mcp",
  "webmcp",
  "webui",
  "completion",
] as const;

const GLOBAL_FLAGS = [
  "--config",
  "--provider",
  "--model",
  "--quiet",
  "--verbose",
  "--debug",
  "--format",
  "--yolo",
  "--json",
  "--jsonl",
  "--help",
  "--version",
] as const;

export const generateCompletionScript = (shell: "bash" | "zsh" | "pwsh"): string => {
  const cmds = SUBCOMMANDS.join(" ");
  const flags = GLOBAL_FLAGS.join(" ");

  if (shell === "bash") {
    return [
      "_cliai_completions() {",
      '  local cur="${COMP_WORDS[COMP_CWORD]}"',
      '  if [[ "${cur}" == -* ]]; then',
      `    COMPREPLY=( $(compgen -W "${flags}" -- "\${cur}") )`,
      "  else",
      `    COMPREPLY=( $(compgen -W "${cmds}" -- "\${cur}") )`,
      "  fi",
      "}",
      "complete -F _cliai_completions cliai",
      "",
    ].join("\n");
  }

  if (shell === "zsh") {
    return [
      "#compdef cliai",
      "_cliai() {",
      `  local -a commands=(${SUBCOMMANDS.map((c) => `'${c}'`).join(" ")})`,
      `  local -a flags=(${GLOBAL_FLAGS.map((f) => `'${f}'`).join(" ")})`,
      '  _describe "command" commands',
      '  _describe "option" flags',
      "}",
      "compdef _cliai cliai",
      "",
    ].join("\n");
  }

  return [
    "Register-ArgumentCompleter -Native -CommandName cliai -ScriptBlock {",
    "  param($wordToComplete, $commandAst, $cursorPosition)",
    `  $items = @(${[...SUBCOMMANDS, ...GLOBAL_FLAGS].map((x) => `'${x}'`).join(", ")})`,
    '  $items | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {',
    "    [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)",
    "  }",
    "}",
    "",
  ].join("\n");
};

export const registerCompletionCommand = (
  program: Command,
  deps: CliRuntimeDeps,
): void => {
  program
    .command("completion <shell>")
    .description("Generate shell completion script (bash | zsh | pwsh)")
    .action((shell: string) => {
      if (shell !== "bash" && shell !== "zsh" && shell !== "pwsh") {
        throw new Error(`Unsupported shell "${shell}". Expected: bash, zsh, or pwsh.`);
      }
      deps.stdout.write(generateCompletionScript(shell));
    });
};
