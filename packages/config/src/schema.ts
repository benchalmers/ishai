import { z } from "zod";

export const ProviderTypeSchema = z.enum([
  "openai-compat",
  "anthropic",
  "google",
  "openai",
]);

export type ProviderType = z.infer<typeof ProviderTypeSchema>;

export const ProviderConfigSchema = z
  .object({
    type: ProviderTypeSchema,
    baseUrl: z.string().url().optional(),
    apiKey: z.string().optional(),
    defaultModel: z.string().optional(),
    headers: z.record(z.string()).optional(),
  })
  .strict();

export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;

export const PluginEntrySchema = z
  .object({
    specifier: z.string().min(1),
    enabled: z.boolean().default(true),
    options: z.record(z.unknown()).optional(),
  })
  .strict();

export type PluginEntry = z.infer<typeof PluginEntrySchema>;

export const ToolPolicyActionSchema = z.enum(["allow", "ask", "deny"]);

export type ToolPolicyAction = z.infer<typeof ToolPolicyActionSchema>;

export const DEFAULT_SENSITIVE_COMMANDS: readonly string[] = [
  "ssh",
  "scp",
  "sftp",
  "rsync",
  "sudo",
  "su",
  "doas",
  "runas",
];

export const ToolsConfigSchema = z
  .object({
    defaultPolicy: ToolPolicyActionSchema.default("ask"),
    workspaceSandbox: z.boolean().default(true),
    yolo: z.boolean().default(false),
    auto: z.boolean().default(false),
    readonly: z.boolean().default(false),
    shell: z.string().min(1).optional(),
    sensitiveCommands: z.array(z.string()).default([...DEFAULT_SENSITIVE_COMMANDS]),
    policy: z.record(ToolPolicyActionSchema).default({
      read: "allow",
      glob: "allow",
      grep: "allow",
      skill_on: "allow",
      mcp_on: "allow",
      write: "ask",
      edit: "ask",
      bash: "ask",
      ishai: "ask",
      ask_question: "allow",
    }),
  })
  .strict();

export type ToolsConfig = z.infer<typeof ToolsConfigSchema>;

export const DEFAULT_SYSTEM_TEMPLATE = [
  "You are ishai, a helpful, concise, and durable command-line AI agent.",
  "When work remains to complete the user's request, call tools directly instead of ending your turn with narration only.",
  "",
  "{{agents_md}}",
  "",
  "{{skills}}",
  "",
  "{{mcp}}",
  "",
  "{{codemode}}",
  "",
  "{{subagents}}",
  "",
  "{{env}}",
].join("\n");

export const PromptsConfigSchema = z
  .object({
    systemTemplate: z.string().default(DEFAULT_SYSTEM_TEMPLATE),
    systemFile: z.string().min(1).optional(),
    systemRaw: z.string().optional(),
  })
  .strict();

export const UiConfigSchema = z
  .object({
    nonInteractiveQuestionMode: z.enum(["decide", "pause"]).default("decide"),
  })
  .strict();

export const SkillsConfigSchema = z
  .object({
    enabled: z.array(z.string()).default([]),
    disabled: z.array(z.string()).default([]),
    on: z.array(z.string()).default([]),
  })
  .strict();

export const McpServerConfigSchema = z.discriminatedUnion("transport", [
  z
    .object({
      transport: z.literal("stdio"),
      command: z.string().min(1),
      args: z.array(z.string()).default([]),
      env: z.record(z.string()).optional(),
      description: z.string().optional(),
      enabled: z.boolean().default(true),
    })
    .strict(),
  z
    .object({
      transport: z.literal("http"),
      url: z.string().url(),
      headers: z.record(z.string()).optional(),
      description: z.string().optional(),
      enabled: z.boolean().default(true),
    })
    .strict(),
]);

export type McpServerConfig = z.infer<typeof McpServerConfigSchema>;

export const McpConfigSchema = z
  .object({
    servers: z.record(McpServerConfigSchema).default({}),
    on: z.array(z.string()).default([]),
  })
  .strict();

export const WebMcpConfigSchema = z
  .object({
    cdpUrl: z.string().url().default("http://127.0.0.1:9222"),
  })
  .strict();

export const CodemodeConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    timeoutMs: z.number().int().positive().default(30_000),
  })
  .strict();

export const SubagentsConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
  })
  .strict();

export const CliConfigSchema = z
  .object({
    quiet: z.boolean().default(false),
    verbose: z.boolean().default(false),
    debug: z.boolean().default(false),
    format: z.boolean().default(false),
    json: z.boolean().default(false),
    jsonl: z.boolean().default(false),
  })
  .strict();

export const WebUiConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    port: z.number().int().min(0).optional(),
  })
  .strict();

export const AgentRuntimeConfigSchema = z
  .object({
    newSession: z.boolean().default(false),
    autonomous: z.boolean().default(false),
    maxSteps: z.number().int().positive().default(20),
    timeoutMs: z.number().int().positive().optional(),
    retries: z.number().int().min(0).default(0),
    autoCompactChars: z.number().int().min(0).default(0),
    verifyCompletion: z.boolean().default(true),
    maxContinuations: z.number().int().min(0).default(3),
  })
  .strict();

export const IshaiConfigSchema = z
  .object({
    defaultProvider: z.string().optional(),
    defaultModel: z.string().optional(),
    providers: z.record(ProviderConfigSchema).default({}),
    plugins: z.record(PluginEntrySchema).default({}),
    cli: CliConfigSchema.default({}),
    tools: ToolsConfigSchema.default({}),
    prompts: PromptsConfigSchema.default({}),
    ui: UiConfigSchema.default({}),
    webui: WebUiConfigSchema.default({}),
    skills: SkillsConfigSchema.default({}),
    mcp: McpConfigSchema.default({}),
    webmcp: WebMcpConfigSchema.default({}),
    codemode: CodemodeConfigSchema.default({}),
    subagents: SubagentsConfigSchema.default({}),
    agent: AgentRuntimeConfigSchema.default({}),
  })
  .strict();

export type IshaiConfig = z.infer<typeof IshaiConfigSchema>;

export const DEFAULT_CONFIG: IshaiConfig = IshaiConfigSchema.parse({});
