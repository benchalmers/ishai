import type { Command } from "commander";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import {
  createConfigArea,
  loadConfig,
  loadSecrets,
  resolveSecret,
} from "@ishai/config";
import {
  CORE_MESSAGES,
  createIshaiKernel,
  parseCompletionCheck,
  runAgentLoop,
  type AgentEvent,
  type IshaiPlugin,
} from "@ishai/core";
import {
  buildEnvSummary,
  discoverAgentsMd,
  discoverSkills,
  formatAgentsMd,
  generateSkillsPrompt,
  renderSystemPrompt,
} from "@ishai/prompts";
import {
  createLlmInvoker,
  createProviderRegistry,
  resolveProviderAndModel,
  streamCatCompletion,
} from "@ishai/providers";
import {
  appendNode,
  clearAbortSignal,
  compactSession,
  consumeSteering,
  createSession,
  createSessionStore,
  estimateMessagesChars,
  getBranchHistory,
  getLastSession,
  getSessionMeta,
  hasAbortSignal,
  nodesToChatMessages,
  setPendingQuestion,
} from "@ishai/session";
import { createBuiltinTools, evaluateToolPolicy } from "@ishai/tools";
import { createCodemodePlugin } from "@ishai/codemode";
import { createMcpPlugin } from "@ishai/plugin-mcp";
import { prepareMcpConnection } from "../mcp-auth.js";
import { createSubagentManager, createSubagentsPlugin } from "@ishai/subagents";
import { startWebUiServer, type WebUiServer } from "@ishai/plugin-webui";
import {
  createTerminalQuestionUi,
  formatAgentEvent,
  formatStreamChunk,
  promptToolApproval,
} from "@ishai/ui";
import { loadAttachments } from "../attachments.js";
import { createDebugLogger } from "../debug.js";
import { resolveTextInput } from "../io.js";
import { CLI_MESSAGES } from "../messages.js";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

const execFileAsync = promisify(execFile);

const collectOption = (value: string, previous: readonly string[]): readonly string[] => [
  ...previous,
  value,
];

export const registerRunCommands = (
  program: Command,
  deps: CliRuntimeDeps,
  getGlobals: () => GlobalCliOptions,
): void => {
  const openArea = () =>
    createConfigArea({
      configDir: getGlobals().config,
      homeDir: deps.homeDir,
      env: deps.env,
    });

  program
    .command("cat [filename]")
    .description(CLI_MESSAGES.catDesc)
    .option("--provider <provider>", "Provider override")
    .option("--model <model>", "Model override")
    .option("--system <text>", "Optional system prompt")
    .option("--attach <file>", "Attach a file (image, PDF, or text); repeatable", collectOption, [])
    .option("--timeout <ms>", "Request timeout in milliseconds")
    .option("--retries <n>", "Retry count on transient 429/5xx errors")
    .option("-f, --format", "Format output (equivalent to piping through ishai format)")
    .option("--json", "Emit JSON output")
    .action(
      async (
        filename: string | undefined,
        opts: {
          readonly provider?: string;
          readonly model?: string;
          readonly system?: string;
          readonly attach?: readonly string[];
          readonly timeout?: string;
          readonly retries?: string;
          readonly format?: boolean;
          readonly json?: boolean;
        },
      ) => {
        const globals = getGlobals();
        const debug = createDebugLogger(Boolean(globals.debug), deps.stderr);
        const area = await openArea();
        const config = await loadConfig(area);
        const secrets = await loadSecrets(area);

        debug.log("config", "resolved hconfig area", {
          currentDir: area.currentDir,
          stateDir: area.stateDir,
        });

        const prompt = await resolveTextInput(filename, deps.cwd, deps.stdin, {
          allowLiteralString: false,
        });

        const selection = resolveProviderAndModel(config, {
          provider: opts.provider ?? globals.provider,
          model: opts.model ?? globals.model,
        });
        debug.log("cat", "invoking model", {
          provider: selection.providerName,
          type: selection.providerConfig.type,
          model: selection.modelId,
          baseUrl: selection.providerConfig.baseUrl,
          promptChars: prompt.length,
        });
        const apiKey = resolveSecret(selection.providerConfig.apiKey, {
          env: deps.env,
          secrets,
        });

        const providerRegistry = createProviderRegistry();
        const model = providerRegistry.createModel(
          selection.providerConfig,
          selection.modelId,
          apiKey,
        );

        const attachments = await loadAttachments(opts.attach, deps.cwd);
        const timeoutMs = opts.timeout
          ? Number.parseInt(opts.timeout, 10)
          : config.agent.timeoutMs;
        const retries = opts.retries
          ? Number.parseInt(opts.retries, 10)
          : config.agent.retries;

        const useJson = Boolean(opts.json || globals.json);
        const useFormat = Boolean(opts.format || globals.format) && !useJson;
        const runner = deps.streamCat ?? streamCatCompletion;
        const startedAt = Date.now();
        const text = await runner({
          model,
          prompt,
          attachments,
          system: opts.system,
          timeoutMs,
          retries,
          onTextDelta: (delta) => {
            if (!useJson) {
              deps.stdout.write(
                useFormat ? formatStreamChunk(delta, { color: deps.isTTY }) : delta,
              );
            }
          },
        });
        debug.log("cat", "completed", {
          elapsedMs: Date.now() - startedAt,
          responseChars: text.length,
        });

        if (useJson) {
          deps.stdout.write(
            `${JSON.stringify(
              {
                provider: selection.providerName,
                model: selection.modelId,
                text,
              },
              null,
              2,
            )}\n`,
          );
        }
      },
    );

  program
    .command("agent [input]")
    .description(CLI_MESSAGES.agentDesc)
    .option("--new", "Start a brand-new session instead of resuming last used")
    .option("--session <id>", "Target a specific session ID")
    .option("--from <subid>", "Branch from a specific interaction point subid")
    .option("--provider <provider>", "Provider override")
    .option("--model <model>", "Model override")
    .option("--system <template>", "Inline system prompt template")
    .option("--system-file <path>", "Load system prompt template from file")
    .option("--system-raw <text>", "Use raw system prompt without template rendering")
    .option("--auto", "Auto-approve allowed/ask tools")
    .option("--yolo", "Allow all tool calls without permission prompts (bypasses workspace sandbox)")
    .option("--readonly", "Restrict tools to read-only operations")
    .option("--autonomous", "Auto-select 'Let agent decide' on agent questions")
    .option("--webui", "Start an inline Web UI server for answering agent questions (off by default)")
    .option("--webui-port <port>", "Port for inline --webui server (defaults to ephemeral port)")
    .option("--codemode", "Enable Code Mode tool and system prompt instructions")
    .option("--no-codemode", "Disable Code Mode tool and system prompt instructions")
    .option("--subagents", "Enable subagent delegation tools and system prompt instructions")
    .option("--no-subagents", "Disable subagent delegation tools and system prompt instructions")
    .option("--attach <file>", "Attach a file (image, PDF, or text); repeatable", collectOption, [])
    .option("--max-steps <n>", "Maximum agent loop steps")
    .option("--verify-completion", "Check whether the original goal is complete before ending a turn")
    .option("--no-verify-completion", "Disable automatic goal-completion continuation checks")
    .option("--max-continuations <n>", "Maximum automatic continuations when goal is incomplete")
    .option("--timeout <ms>", "Per-request LLM timeout in milliseconds")
    .option("--retries <n>", "Retry count on transient 429/5xx errors")
    .option("-f, --format", "Format output (equivalent to piping through ishai format)")
    .option("--json", "Emit final JSON result")
    .option("--jsonl", "Emit JSONL event stream")
    .action(
      async (
        inputArg: string | undefined,
        opts: {
          readonly new?: boolean;
          readonly session?: string;
          readonly from?: string;
          readonly provider?: string;
          readonly model?: string;
          readonly system?: string;
          readonly systemFile?: string;
          readonly systemRaw?: string;
          readonly auto?: boolean;
          readonly yolo?: boolean;
          readonly readonly?: boolean;
          readonly autonomous?: boolean;
          readonly webui?: boolean;
          readonly webuiPort?: string;
          readonly codemode?: boolean;
          readonly subagents?: boolean;
          readonly attach?: readonly string[];
          readonly maxSteps?: string;
          readonly verifyCompletion?: boolean;
          readonly maxContinuations?: string;
          readonly timeout?: string;
          readonly retries?: string;
          readonly format?: boolean;
          readonly json?: boolean;
          readonly jsonl?: boolean;
        },
      ) => {
        const globals = getGlobals();
        const debug = createDebugLogger(Boolean(globals.debug), deps.stderr);
        const area = await openArea();
        const config = await loadConfig(area);
        const secrets = await loadSecrets(area);
        const store = createSessionStore(area.stateDir);

        debug.log("config", "resolved hconfig area", {
          currentDir: area.currentDir,
          stateDir: area.stateDir,
        });

        const userInput = await resolveTextInput(inputArg, deps.cwd, deps.stdin, {
          allowLiteralString: true,
        });

        // Resume-by-default unless --new is passed
        const last = await getLastSession(store);
        const sessionMeta = opts.new
          ? await createSession(store)
          : opts.session
            ? (await getSessionMeta(store, opts.session)) ?? (await createSession(store, opts.session))
            : last
              ? (await getSessionMeta(store, last.sessionId)) ?? (await createSession(store, last.sessionId))
              : await createSession(store);

        const parentSubId = opts.from ?? sessionMeta.headSubId;
        const branchNodes = await getBranchHistory(store, sessionMeta.sessionId, parentSubId);
        const history = nodesToChatMessages(branchNodes);

        debug.log("session", "loaded session context", {
          sessionId: sessionMeta.sessionId,
          parentSubId,
          historyMessages: history.length,
        });

        const selection = resolveProviderAndModel(config, {
          provider: opts.provider ?? globals.provider,
          model: opts.model ?? globals.model,
        });
        debug.log("provider", "selected provider and model", {
          provider: selection.providerName,
          type: selection.providerConfig.type,
          model: selection.modelId,
          baseUrl: selection.providerConfig.baseUrl,
        });
        const apiKey = resolveSecret(selection.providerConfig.apiKey, {
          env: deps.env,
          secrets,
        });

        const providerRegistry = createProviderRegistry();
        const model = providerRegistry.createModel(
          selection.providerConfig,
          selection.modelId,
          apiKey,
        );

        const kernel = createIshaiKernel({ cwd: deps.cwd });

        const nonInteractive = Boolean(opts.autonomous || !deps.isTTY);
        const defaultQuestionUi = createTerminalQuestionUi({
          input: deps.stdin,
          output: deps.stderr,
          nonInteractive,
        });

        const builtinPlugin: IshaiPlugin = {
          id: "ishai-builtin",
          version: "0.1.0",
          activate: ({ services }) => {
            services.registry.registerQuestionUi(async (prompt) => {
              if (nonInteractive && config.ui.nonInteractiveQuestionMode === "pause") {
                await setPendingQuestion(store, sessionMeta.sessionId, {
                  id: prompt.id ?? `q-${Date.now()}`,
                  question: prompt.question,
                  options: [...prompt.options],
                });
                return { choice: null, letAgentDecide: true };
              }
              return defaultQuestionUi(prompt);
            });

            const tools = createBuiltinTools({
              shell: config.tools.shell,
              askQuestion: async (prompt) => {
                const handler = services.registry.getQuestionUi() ?? defaultQuestionUi;
                return handler(prompt);
              },
              runIshai: async (args, runOpts) => {
                try {
                  const { stdout, stderr } = await execFileAsync(
                    process.execPath,
                    [process.argv[1] ?? "", ...(runOpts.configDir ? ["--config", runOpts.configDir] : []), ...args],
                    { cwd: runOpts.cwd },
                  );
                  return { stdout, stderr, exitCode: 0 };
                } catch (error) {
                  const err = error as { stdout?: string; stderr?: string; code?: number };
                  return {
                    stdout: err.stdout ?? "",
                    stderr: err.stderr ?? String(error),
                    exitCode: typeof err.code === "number" ? err.code : 1,
                  };
                }
              },
            });
            tools.forEach((tool) => services.registry.registerTool(tool));
          },
        };

        kernel.register(builtinPlugin);

        const evaluateToolDecision = async (
          tool: { readonly name: string; readonly category: "read" | "write" | "exec" | "orchestrate" | "interactive" },
          args: Readonly<Record<string, unknown>>,
        ): Promise<"allow" | "deny"> => {
          // Codemode and subagent tools enforce policy on their own inner/child tool calls
          if (tool.name === "codemode" || tool.name.startsWith("subagent_")) return "allow";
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
        };

        const codemodeEnabled =
          opts.codemode !== undefined ? opts.codemode : config.codemode.enabled;
        if (codemodeEnabled) {
          kernel.register(
            createCodemodePlugin({
              timeoutMs: config.codemode.timeoutMs,
              evaluatePolicy: evaluateToolDecision,
            }),
          );
        }

        const subagentsEnabled =
          opts.subagents !== undefined ? opts.subagents : config.subagents.enabled;
        if (subagentsEnabled) {
          const subagentManager = createSubagentManager({
            stateDir: area.stateDir,
            configDir: area.currentDir,
            inheritedAgentArgs: [
              "--provider",
              selection.providerName,
              "--model",
              selection.modelId,
            ],
          });
          kernel.register(createSubagentsPlugin(subagentManager));
        }

        if (Object.keys(config.mcp.servers).length > 0) {
          const preparedEntries = await Promise.all(
            Object.entries(config.mcp.servers).map(async ([name, cfg]) => {
              const prep = await prepareMcpConnection({
                area,
                serverName: name,
                cfg,
                env: deps.env,
              });
              return [name, prep] as const;
            }),
          );
          const resolvedServers = Object.fromEntries(
            preparedEntries.map(([name, prep]) => [name, prep.resolvedCfg]),
          );
          const refreshers = new Map(
            preparedEntries.map(([name, prep]) => [name, prep.onUnauthorized]),
          );
          kernel.register(
            createMcpPlugin({
              servers: resolvedServers,
              getOnUnauthorized: (name) => refreshers.get(name),
            }),
          );
        }

        let inlineWebUi: WebUiServer | null = null;
        if (opts.webui) {
          const requestedPort = opts.webuiPort ? Number.parseInt(opts.webuiPort, 10) : 0;
          inlineWebUi = await startWebUiServer({
            host: "127.0.0.1",
            port: requestedPort,
            sessionStore: store,
          });
          kernel.register({
            id: "ishai-inline-webui",
            version: "0.1.0",
            dependencies: ["ishai-builtin"],
            activate: ({ services }) => {
              services.registry.registerQuestionUi(inlineWebUi!.askQuestion);
            },
          });
          if (!globals.quiet) {
            deps.stderr.write(`[webui] listening at ${inlineWebUi.url}\n`);
          }
        }

        // Load enabled user plugins from hconfig
        const enabledPlugins = Object.values(config.plugins).filter((p) => p.enabled);
        await enabledPlugins.reduce(
          (chain, entry) =>
            chain.then(() =>
              kernel.load(entry.specifier, { options: entry.options }).catch((err) => {
                if (!globals.quiet) {
                  deps.stderr.write(`[plugin-warn] failed to load ${entry.specifier}: ${String(err)}\n`);
                }
              }),
            ),
          Promise.resolve(),
        );

        await kernel.start();

        if (debug.enabled) {
          let llmStartedAt = 0;
          let toolStartedAt = 0;
          debug.log("kernel", "plugins started", {
            tools: kernel.registry.listTools().map((t) => t.name),
          });
          kernel.registry.registerHook("beforeLlmCall", (payload) => {
            llmStartedAt = Date.now();
            debug.log("llm", "request started", { step: payload.step });
          });
          kernel.registry.registerHook("afterLlmCall", (payload) => {
            const turn = payload.turn as { readonly text: string; readonly toolCalls: readonly unknown[] } | undefined;
            debug.log("llm", "response received", {
              step: payload.step,
              elapsedMs: Date.now() - llmStartedAt,
              textChars: turn?.text.length ?? 0,
              toolCalls: turn?.toolCalls.length ?? 0,
            });
          });
          kernel.registry.registerHook("beforeToolCall", (payload) => {
            toolStartedAt = Date.now();
            const call = payload.call as { readonly name: string; readonly args: unknown } | undefined;
            debug.log("tool", "executing", { name: call?.name, args: call?.args });
          });
          kernel.registry.registerHook("afterToolCall", (payload) => {
            const res = payload.result as { readonly name: string; readonly isError: boolean; readonly output: string } | undefined;
            debug.log("tool", "finished", {
              name: res?.name,
              isError: res?.isError,
              elapsedMs: Date.now() - toolStartedAt,
              outputChars: res?.output.length ?? 0,
            });
          });
          kernel.registry.registerHook("onSteer", (payload) => {
            debug.log("steer", "applied steering guidance", payload);
          });
          kernel.registry.registerHook("afterCompletionCheck", (payload) => {
            debug.log("goal-check", "evaluated turn completion", payload);
          });
          kernel.registry.registerHook("afterTurn", (payload) => {
            debug.log("turn", "completed", {
              sessionId: payload.sessionId,
              finalChars: typeof payload.finalText === "string" ? payload.finalText.length : 0,
            });
          });
        }

        try {
          const systemPrompt = await (async (): Promise<string> => {
            if (opts.systemRaw) return opts.systemRaw;
            const template = opts.systemFile
              ? await readFile(resolve(deps.cwd, opts.systemFile), "utf8")
              : opts.system ?? config.prompts.systemTemplate;

            const agentsEntries = await discoverAgentsMd({ cwd: deps.cwd, homeDir: deps.homeDir });
            const skills = await discoverSkills({ cwd: deps.cwd, homeDir: deps.homeDir });

            const customVarEntries = await Promise.all(
              Object.entries(kernel.registry.listPromptVariables()).map(
                async ([key, resolver]) => [
                  key,
                  await resolver({ cwd: deps.cwd, sessionId: sessionMeta.sessionId }),
                ] as const,
              ),
            );

            return renderSystemPrompt(template, {
              agents_md: formatAgentsMd(agentsEntries),
              skills: generateSkillsPrompt(skills, {
                enabled: [...config.skills.enabled, ...sessionMeta.enabledSkills],
                disabled: [...config.skills.disabled, ...sessionMeta.disabledSkills],
              }),
              env: buildEnvSummary(deps.cwd, { shell: config.tools.shell }),
              ...Object.fromEntries(customVarEntries),
            });
          })();

          const useJson = Boolean(opts.json || globals.json);
          const useJsonl = Boolean(opts.jsonl || globals.jsonl);
          const useFormat = Boolean(opts.format || globals.format) && !useJson && !useJsonl;
          const customFormatter = kernel.registry.getFormatter("default");

          const onEvent = (event: AgentEvent): void => {
            if (useJsonl) {
              deps.stdout.write(`${JSON.stringify(event)}\n`);
              return;
            }
            if (useFormat) {
              const formatted = customFormatter
                ? customFormatter(event)
                : formatAgentEvent(event, { color: deps.isTTY });
              deps.stdout.write(formatted);
              return;
            }
            if (!useJson && event.type === "text-delta") {
              deps.stdout.write(event.delta);
              return;
            }
            if (!globals.quiet && !useJson) {
              if (event.type === "tool-call") {
                deps.stderr.write(`[tool] ${event.name} ${JSON.stringify(event.args)}\n`);
              } else if (event.type === "steer") {
                deps.stderr.write(`[steer] ${event.message}\n`);
              } else if (event.type === "continue") {
                deps.stderr.write(`[continue] (${event.attempt}) ${event.reason}\n`);
              }
            }
          };

          const invokerOptions = {
            timeoutMs: opts.timeout ? Number.parseInt(opts.timeout, 10) : config.agent.timeoutMs,
            retries: opts.retries ? Number.parseInt(opts.retries, 10) : config.agent.retries,
          };
          const maxSteps = opts.maxSteps
            ? Number.parseInt(opts.maxSteps, 10)
            : config.agent.maxSteps;
          const attachments = await loadAttachments(opts.attach, deps.cwd);

          let effectiveParentSubId = parentSubId;
          let effectiveHistory = history;
          if (
            config.agent.autoCompactChars > 0 &&
            estimateMessagesChars(history) > config.agent.autoCompactChars
          ) {
            debug.log("session", "auto-compacting session history", {
              chars: estimateMessagesChars(history),
              threshold: config.agent.autoCompactChars,
            });
            const compactRunner = deps.streamCat ?? streamCatCompletion;
            const summaryNode = await compactSession(
              store,
              sessionMeta.sessionId,
              async (msgs) =>
                compactRunner({
                  model,
                  system: "Summarize the conversation concisely so the agent can continue.",
                  prompt: msgs.map((m) => `${m.role}: ${m.content}`).join("\n\n"),
                  onTextDelta: () => undefined,
                }),
              parentSubId,
            );
            effectiveParentSubId = summaryNode.subId;
            effectiveHistory = nodesToChatMessages([summaryNode]);
          }

          const llm = deps.createLlm
            ? deps.createLlm(model, invokerOptions)
            : createLlmInvoker(model, invokerOptions);

          const verifyEnabled =
            opts.verifyCompletion !== undefined
              ? opts.verifyCompletion
              : config.agent.verifyCompletion;
          const maxContinuations = opts.maxContinuations
            ? Number.parseInt(opts.maxContinuations, 10)
            : config.agent.maxContinuations;

          const verifyCompletion = verifyEnabled
            ? async (ctx: {
                readonly userInput: string;
                readonly assistantText: string;
                readonly toolResults: readonly { readonly name: string; readonly isError: boolean }[];
              }) => {
                const checkPrompt = [
                  `Original user goal:\n${ctx.userInput}`,
                  "",
                  `Tools executed so far: ${ctx.toolResults.length} (${ctx.toolResults.map((r) => `${r.name}${r.isError ? ":err" : ""}`).join(", ") || "none"})`,
                  "",
                  `Assistant's latest response:\n${ctx.assistantText}`,
                ].join("\n");

                try {
                  const res = await llm({
                    systemPrompt: CORE_MESSAGES.completionVerifierSystemPrompt,
                    messages: [{ role: "user", content: checkPrompt }],
                    tools: [],
                    onTextDelta: () => undefined,
                  });
                  return parseCompletionCheck(res.text);
                } catch {
                  return { status: "complete" as const };
                }
              }
            : undefined;

          const loopResult = await runAgentLoop({
            sessionId: sessionMeta.sessionId,
            parentSubId: effectiveParentSubId,
            systemPrompt,
            history: effectiveHistory,
            userInput,
            attachments,
            registry: kernel.registry,
            cwd: deps.cwd,
            configDir: area.currentDir,
            maxSteps,
            maxContinuations,
            llm,
            verifyCompletion,
            evaluatePolicy: evaluateToolDecision,
            consumeSteering: () => consumeSteering(store, sessionMeta.sessionId),
            checkAbort: async () => {
              const aborted = await hasAbortSignal(store, sessionMeta.sessionId);
              if (aborted) await clearAbortSignal(store, sessionMeta.sessionId);
              return aborted;
            },
            onEvent,
          });

          const savedNode = await appendNode(store, sessionMeta.sessionId, {
            parentSubId: effectiveParentSubId,
            userInput,
            assistantText: loopResult.finalText,
            toolCalls: loopResult.toolCalls,
            toolResults: loopResult.toolResults,
            usage: loopResult.usage,
          });

          if (useJson) {
            deps.stdout.write(
              `${JSON.stringify(
                {
                  sessionId: sessionMeta.sessionId,
                  subId: savedNode.subId,
                  parentSubId: effectiveParentSubId,
                  text: loopResult.finalText,
                  usage: loopResult.usage,
                  toolCalls: loopResult.toolCalls,
                  toolResults: loopResult.toolResults,
                },
                null,
                2,
              )}\n`,
            );
          } else if (!useJsonl && !globals.quiet) {
            deps.stderr.write(CLI_MESSAGES.sessionHeader(sessionMeta.sessionId, savedNode.subId));
          }
        } finally {
          await kernel.stop();
          if (inlineWebUi) {
            await inlineWebUi.close();
          }
        }
      },
    );
};
