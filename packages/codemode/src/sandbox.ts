import vm from "node:vm";
import { CORE_MESSAGES, type ToolDefinition } from "@cliai/core";
import { CODEMODE_MESSAGES } from "./messages.js";
import { validateCodemodeAst } from "./validate.js";

export interface ExecuteCodemodeParams {
  readonly code: string;
  readonly tools: readonly ToolDefinition[];
  readonly cwd: string;
  readonly sessionId?: string;
  readonly configDir?: string;
  readonly timeoutMs?: number;
  readonly evaluatePolicy: (
    tool: ToolDefinition,
    args: Readonly<Record<string, unknown>>,
  ) => Promise<"allow" | "deny">;
}

export interface ExecuteCodemodeResult {
  readonly value: unknown;
  readonly logs: readonly string[];
}

const formatLogArg = (arg: unknown): string =>
  typeof arg === "string" ? arg : JSON.stringify(arg);

export const executeCodemode = async (
  params: ExecuteCodemodeParams,
): Promise<ExecuteCodemodeResult> => {
  validateCodemodeAst(params.code);

  const timeoutMs = params.timeoutMs ?? 30_000;
  const logs: string[] = [];

  const capture = (...args: unknown[]): void => {
    logs.push(args.map(formatLogArg).join(" "));
  };

  const callableTools = Object.fromEntries(
    params.tools
      .filter((t) => t.name !== "codemode")
      .map((tool) => [
        tool.name,
        async (rawArgs: Record<string, unknown> = {}): Promise<string> => {
          const decision = await params.evaluatePolicy(tool, rawArgs);
          if (decision === "deny") {
            throw new Error(CORE_MESSAGES.toolDenied(tool.name));
          }
          const parsed = tool.inputSchema.parse(rawArgs);
          return tool.execute(parsed, {
            cwd: params.cwd,
            sessionId: params.sessionId,
            configDir: params.configDir,
          });
        },
      ]),
  );

  const sandbox = vm.createContext({
    tools: Object.freeze(callableTools),
    console: Object.freeze({
      log: capture,
      info: capture,
      warn: capture,
      error: capture,
    }),
    JSON,
    Math,
    Date,
    Array,
    Object,
    Promise,
    Map,
    Set,
    RegExp,
    URL,
    URLSearchParams,
    Number,
    String,
    Boolean,
  });

  const runner = vm.runInContext(
    `(async () => {\n${params.code}\n})`,
    sandbox,
    { timeout: timeoutMs },
  ) as () => Promise<unknown>;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(CODEMODE_MESSAGES.timeoutError(timeoutMs)));
    }, timeoutMs);
    timer.unref?.();
  });

  try {
    const value = await Promise.race([runner(), timeoutPromise]);
    return { value, logs };
  } finally {
    if (timer) clearTimeout(timer);
  }
};
