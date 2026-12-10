import type { Command } from "commander";
import {
  createConfigArea,
  loadConfig,
  ProviderTypeSchema,
  saveConfig,
  saveSecret,
} from "@ishai/config";
import { CLI_MESSAGES } from "../messages.js";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

export const registerProviderCommands = (
  program: Command,
  deps: CliRuntimeDeps,
  getGlobals: () => GlobalCliOptions,
): void => {
  const cmd = program.command("provider").description(CLI_MESSAGES.providerDesc);

  const openArea = () =>
    createConfigArea({
      configDir: getGlobals().config,
      homeDir: deps.homeDir,
      env: deps.env,
    });

  cmd
    .command("add <name>")
    .description("Add or update a provider configuration")
    .requiredOption("--type <type>", "Provider type: openai-compat | anthropic | google | openai")
    .option("--base-url <url>", "Optional custom base URL")
    .option("--api-key <key>", "API key literal or env:VAR_NAME reference")
    .option("--default-model <model>", "Default model for this provider")
    .action(
      async (
        name: string,
        opts: {
          readonly type: string;
          readonly baseUrl?: string;
          readonly apiKey?: string;
          readonly defaultModel?: string;
        },
      ) => {
        const area = await openArea();
        const config = await loadConfig(area);
        const type = ProviderTypeSchema.parse(opts.type);

        let apiKeyRef = opts.apiKey;
        if (opts.apiKey && !opts.apiKey.startsWith("env:") && !opts.apiKey.startsWith("secret:")) {
          await saveSecret(area, name, opts.apiKey);
          apiKeyRef = `secret:${name}`;
        }

        const updated = {
          ...config,
          providers: {
            ...config.providers,
            [name]: {
              type,
              baseUrl: opts.baseUrl,
              apiKey: apiKeyRef,
              defaultModel: opts.defaultModel,
            },
          },
        };
        await saveConfig(area, updated);
      },
    );

  cmd
    .command("remove <name>")
    .description("Remove a configured provider")
    .action(async (name: string) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const nextProviders = Object.fromEntries(
        Object.entries(config.providers).filter(([k]) => k !== name),
      );
      await saveConfig(area, {
        ...config,
        defaultProvider: config.defaultProvider === name ? undefined : config.defaultProvider,
        providers: nextProviders,
      });
    });

  cmd
    .command("default <name>")
    .description("Set the default provider (and optional default model)")
    .option("--model <model>", "Default model")
    .action(async (name: string, opts: { readonly model?: string }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      if (!config.providers[name]) {
        throw new Error(CLI_MESSAGES.providerNotFound(name));
      }
      await saveConfig(area, {
        ...config,
        defaultProvider: name,
        defaultModel: opts.model ?? config.defaultModel,
      });
    });

  cmd
    .command("list")
    .description("List configured providers")
    .option("--json", "Emit JSON output")
    .action(async (opts: { readonly json?: boolean }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      if (opts.json || getGlobals().json) {
        deps.stdout.write(
          `${JSON.stringify(
            {
              defaultProvider: config.defaultProvider ?? null,
              defaultModel: config.defaultModel ?? null,
              providers: config.providers,
            },
            null,
            2,
          )}\n`,
        );
        return;
      }

      const lines = Object.entries(config.providers).map(([name, p]) => {
        const star = config.defaultProvider === name ? "* " : "  ";
        return `${star}${name} (${p.type})${p.defaultModel ? ` [${p.defaultModel}]` : ""}`;
      });
      deps.stdout.write(`${lines.join("\n")}\n`);
    });
};
