import type { Command } from "commander";
import { createConfigArea } from "@ishai/config";
import { createSubagentManager, generateSubagentsPrompt } from "@ishai/subagents";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

export const registerSubagentCommands = (
  program: Command,
  deps: CliRuntimeDeps,
  getGlobals: () => GlobalCliOptions,
): void => {
  const cmd = program
    .command("subagent")
    .description("Spawn, inspect, steer, wait for, and clean up background subagents");

  const openManager = async () => {
    const globals = getGlobals();
    const area = await createConfigArea({
      configDir: globals.config,
      homeDir: deps.homeDir,
      env: deps.env,
    });
    const inheritedAgentArgs = [
      ...(globals.provider ? ["--provider", globals.provider] : []),
      ...(globals.model ? ["--model", globals.model] : []),
    ];
    return createSubagentManager({
      stateDir: area.stateDir,
      configDir: area.currentDir,
      inheritedAgentArgs,
    });
  };

  cmd
    .command("prompt")
    .description("Print the subagents system prompt instructions")
    .action(() => {
      deps.stdout.write(`${generateSubagentsPrompt()}\n`);
    });

  cmd
    .command("spawn <prompt>")
    .description("Spawn a background ishai subagent in a new durable session")
    .option("--role <role>", "Role label for the subagent", "worker")
    .option("--worktree", "Run the subagent in an isolated git worktree")
    .option("--auto", "Auto-approve allowed/ask tools in the subagent")
    .option("--yolo", "Enable yolo mode in the subagent")
    .action(
      async (
        prompt: string,
        opts: {
          readonly role: string;
          readonly worktree?: boolean;
          readonly auto?: boolean;
          readonly yolo?: boolean;
        },
      ) => {
        const manager = await openManager();
        const record = await manager.spawn({
          prompt,
          role: opts.role,
          cwd: deps.cwd,
          worktree: opts.worktree,
          auto: opts.auto,
          yolo: Boolean(opts.yolo || getGlobals().yolo),
        });
        deps.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
      },
    );

  cmd
    .command("list")
    .description("List all recorded subagents")
    .option("--json", "Emit JSON output")
    .action(async (opts: { readonly json?: boolean }) => {
      const manager = await openManager();
      const records = await manager.list();
      if (opts.json || getGlobals().json) {
        deps.stdout.write(`${JSON.stringify(records, null, 2)}\n`);
        return;
      }
      const lines = records.map(
        (r) => `${r.id} [${r.status}] (${r.role}) session=${r.sessionId}${r.worktree ? ` branch=${r.worktree.branch}` : ""}`,
      );
      deps.stdout.write(`${lines.join("\n")}\n`);
    });

  cmd
    .command("status <id>")
    .description("Show detailed status and output for a subagent")
    .action(async (id: string) => {
      const manager = await openManager();
      const record = await manager.getStatus(id);
      if (!record) throw new Error(`Subagent "${id}" not found.`);
      deps.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
    });

  cmd
    .command("wait <id>")
    .description("Wait for a subagent to finish and print its result")
    .option("--timeout <ms>", "Timeout in milliseconds", "60000")
    .action(async (id: string, opts: { readonly timeout: string }) => {
      const manager = await openManager();
      const record = await manager.wait(id, {
        timeoutMs: Number.parseInt(opts.timeout, 10),
      });
      deps.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
    });

  cmd
    .command("steer <id> <message>")
    .description("Send mid-call steering guidance to a running subagent")
    .option("--abort", "Abort the subagent's current in-flight LLM stream")
    .action(async (id: string, message: string, opts: { readonly abort?: boolean }) => {
      const manager = await openManager();
      await manager.steer(id, message, { abort: opts.abort });
    });

  cmd
    .command("cleanup <id>")
    .description("Stop a subagent if running and remove its temporary git worktree")
    .action(async (id: string) => {
      const manager = await openManager();
      const record = await manager.cleanup(id);
      deps.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
    });
};
