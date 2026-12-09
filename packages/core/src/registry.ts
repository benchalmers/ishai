import type {
  CliaiRegistry,
  FormatterFn,
  HookEventName,
  HookHandler,
  PromptVariableResolver,
  QuestionUiHandler,
  ToolDefinition,
} from "./types.js";

export const createRegistry = (): CliaiRegistry => {
  const tools = new Map<string, ToolDefinition>();
  const hooks = new Map<HookEventName, readonly HookHandler[]>();
  const formatters = new Map<string, FormatterFn>();
  const promptVars = new Map<string, PromptVariableResolver>();
  let questionUi: QuestionUiHandler | undefined;
  let commandRegistrars: readonly ((program: unknown) => void)[] = [];

  return {
    registerTool: (tool) => {
      tools.set(tool.name, tool as ToolDefinition);
    },
    unregisterTool: (name) => {
      tools.delete(name);
    },
    getTool: (name) => tools.get(name),
    listTools: () => Array.from(tools.values()),
    registerHook: (event, handler) => {
      const existing = hooks.get(event) ?? [];
      hooks.set(event, [...existing, handler]);
    },
    runHooks: async (event, payload) => {
      const list = hooks.get(event) ?? [];
      await list.reduce(
        (chain, fn) => chain.then(() => Promise.resolve(fn(payload))),
        Promise.resolve(),
      );
    },
    registerQuestionUi: (handler) => {
      questionUi = handler;
    },
    getQuestionUi: () => questionUi,
    registerFormatter: (name, fn) => {
      formatters.set(name, fn);
    },
    getFormatter: (name) => formatters.get(name),
    registerPromptVariable: (name, resolver) => {
      promptVars.set(name, resolver);
    },
    listPromptVariables: () => Object.fromEntries(promptVars.entries()),
    registerCommand: (registrar) => {
      commandRegistrars = [...commandRegistrars, registrar];
    },
    listCommandRegistrars: () => commandRegistrars,
  };
};
