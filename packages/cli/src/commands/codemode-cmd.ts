import type { Command } from "commander";
import { createConfigArea, loadConfig } from "@ishai/config";
import { executeCodemode, generateCodemodePrompt } from "@ishai/codemode";
import { createBuiltinTools, evaluateToolPolicy } from "@ishai/tools";
import { createTerminalQuestionUi, promptToolApproval } from "@ishai/ui";
import { resolveTextInput } from "../io.js";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

export const registerCodemodeCommands = (
  program: Command,
  deps: CliRuntimeDeps,
  getGlobals: () => GlobalCliOptions,
): void => {
  const cmd = program
    .command("codemode")
    .description("Inspect Code Mode system prompt instructions or run a codemode snippet");

  const openArea = () =>
    createConfigArea({
      configDir: getGlobals().config,
      homeDir: deps.homeDir,
      env: deps.env,
    });

  const makeTools = () =>
    createBuiltinTools({
      askQuestion: createTerminalQuestionUi({
        input: deps.stdin,
        output: deps.stderr,
        nonInteractive: !deps.isTTY,
      }),
      runIshai: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
    });

  cmd
    .command("prompt")
    .description("Generate the Code Mode system prompt instructions")
    .action(() => {
      const prompt = generateCodemodePrompt(makeTools());
      deps.stdout.write(`${prompt}\n`);
    });

  cmd
    .command("exec [code]")
    .description("Execute an async JavaScript codemode snippet (string, file, or stdin)")
    .option("--auto", "Auto-approve allowed/ask tools")
    .option("--yolo", "Allow all tool calls without permission prompts")
    .option("--readonly", "Restrict tools to read-only operations")
    .action(
      async (
        codeArg: string | undefined,
        opts: { readonly auto?: boolean; readonly yolo?: boolean; readonly readonly?: boolean },
      ) => {
        const globals = getGlobals();
        const area = await openArea();
        const config = await loadConfig(area);
        const code = await resolveTextInput(codeArg, deps.cwd, deps.stdin, {
          allowLiteralString: true,
        });

        const result = await executeCodemode({
          code,
          tools: makeTools(),
          cwd: deps.cwd,
          configDir: area.currentDir,
          timeoutMs: config.codemode.timeoutMs,
          evaluatePolicy: async (tool, args) => {
            const action = evaluateToolPolicy(
              tool.name,
              tool.category,
              config.tools,
              {
                auto: opts.auto,
                readonly: opts.readonly,
                yolo: Boolean(opts.yolo || globals.yolo),
              },
              { cwd: deps.cwd, args },
            );
            if (action === "allow" || action === "deny") return action;
            if (!deps.isTTY) return "deny";
            return promptToolApproval(tool.name, args, {
              input: deps.stdin,
              output: deps.stderr,
            });
          },
        });

        deps.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      },
    );
};
