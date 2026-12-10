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
    .name("cliai")
    .description(CLI_MESSAGES.appDescription)
    .version("0.1.0")
    .option("--config <dir>", "Use an ad-hoc hconfig directory")
    .option("--provider <name>", "Override active provider")
    .option("--model <id>", "Override active model")
    .option("-q, --quiet", "Suppress diagnostic output on stderr")
    .option("-v, --verbose", "Verbose diagnostic output on stderr")
    .option("-d, --debug", "Emit timestamped debug logs on stderr")
    .option("-f, --format", "Format output on stdout (equivalent to piping through cliai format)")
    .option("--yolo", "Allow all tool calls without permission prompts (bypasses workspace sandbox)")
    .option("--json", "Emit JSON output on stdout")
    .option("--jsonl", "Emit JSONL event stream on stdout");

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
