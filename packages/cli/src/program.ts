import { Command } from "commander";
import { registerCodemodeCommands } from "./commands/codemode-cmd.js";
import { registerCompletionCommand } from "./commands/completion-cmd.js";
import { registerConfigCommands } from "./commands/config-cmd.js";
import { registerMcpCommands } from "./commands/mcp-cmd.js";
import { registerPluginCommands } from "./commands/plugin-cmd.js";
import { registerPromptAndSkillCommands } from "./commands/prompt-cmd.js";
import { registerProviderCommands } from "./commands/provider-cmd.js";
import { registerRunCommands } from "./commands/run-cmd.js";
import { registerSessionCommands } from "./commands/session-cmd.js";
import { registerSessionManagementCommands } from "./commands/session-mgmt-cmd.js";
import { registerSubagentCommands } from "./commands/subagent-cmd.js";
import { registerWebMcpAndUiCommands } from "./commands/webmcp-cmd.js";
import { CLI_MESSAGES } from "./messages.js";
import type { CliRuntimeDeps, GlobalCliOptions } from "./types.js";

export const createCliProgram = (deps: CliRuntimeDeps): Command => {
  const program = new Command();

  program
    .name("ishai")
    .description(CLI_MESSAGES.appDescription)
    .version("0.1.0")
    .option("--config <dir>", "Use an ad-hoc hconfig directory")
    .option("--provider <name>", "Override active provider")
    .option("--model <id>", "Override active model")
    .option("-q, --quiet", "Suppress diagnostic output on stderr")
    .option("--no-quiet", "Override cli.quiet config")
    .option("-v, --verbose", "Verbose diagnostic output on stderr")
    .option("--no-verbose", "Override cli.verbose config")
    .option("-d, --debug", "Emit timestamped debug logs on stderr")
    .option("--no-debug", "Override cli.debug config")
    .option("-f, --format", "Format output on stdout (equivalent to piping through ishai format)")
    .option("--no-format", "Override cli.format config")
    .option("--yolo", "Allow all tool calls without permission prompts (bypasses workspace sandbox)")
    .option("--no-yolo", "Override tools.yolo config")
    .option("--json", "Emit JSON output on stdout")
    .option("--no-json", "Override cli.json config")
    .option("--jsonl", "Emit JSONL event stream on stdout")
    .option("--no-jsonl", "Override cli.jsonl config");

  const getGlobals = (): GlobalCliOptions => program.opts<GlobalCliOptions>();

  registerConfigCommands(program, deps, getGlobals);
  registerProviderCommands(program, deps, getGlobals);
  registerPluginCommands(program, deps, getGlobals);
  registerPromptAndSkillCommands(program, deps, getGlobals);
  registerSessionCommands(program, deps, getGlobals);
  registerSessionManagementCommands(program, deps, getGlobals);
  registerMcpCommands(program, deps, getGlobals);
  registerWebMcpAndUiCommands(program, deps, getGlobals);
  registerCodemodeCommands(program, deps, getGlobals);
  registerSubagentCommands(program, deps, getGlobals);
  registerCompletionCommand(program, deps);
  registerRunCommands(program, deps, getGlobals);

  return program;
};
