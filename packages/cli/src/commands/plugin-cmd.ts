import type { Command } from "commander";
import { createConfigArea, loadConfig, saveConfig } from "@ishai/config";
import { CLI_MESSAGES } from "../messages.js";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

export const registerPluginCommands = (
  program: Command,
  deps: CliRuntimeDeps,
  getGlobals: () => GlobalCliOptions,
): void => {
  const cmd = program.command("plugin").description(CLI_MESSAGES.pluginDesc);

  const openArea = () =>
    createConfigArea({
      configDir: getGlobals().config,
      homeDir: deps.homeDir,
      env: deps.env,
    });

  cmd
    .command("add <specifier>")
    .description("Register and enable a plugish plugin in config")
    .option("--name <name>", "Optional alias for the plugin")
    .action(async (specifier: string, opts: { readonly name?: string }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const key = opts.name ?? specifier;
      await saveConfig(area, {
        ...config,
        plugins: {
          ...config.plugins,
          [key]: { specifier, enabled: true },
        },
      });
    });

  cmd
    .command("remove <name>")
    .description("Remove a plugin from config")
    .action(async (name: string) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const nextPlugins = Object.fromEntries(
        Object.entries(config.plugins).filter(([k]) => k !== name),
      );
      await saveConfig(area, { ...config, plugins: nextPlugins });
    });

  const togglePlugin = async (name: string, enabled: boolean): Promise<void> => {
    const area = await openArea();
    const config = await loadConfig(area);
    const existing = config.plugins[name];
    if (!existing) {
      throw new Error(CLI_MESSAGES.pluginNotFound(name));
    }
    await saveConfig(area, {
      ...config,
      plugins: {
        ...config.plugins,
        [name]: { ...existing, enabled },
      },
    });
  };

  cmd
    .command("on <name>")
    .description("Enable a plugin")
    .action(async (name: string) => togglePlugin(name, true));

  cmd
    .command("off <name>")
    .description("Disable a plugin")
    .action(async (name: string) => togglePlugin(name, false));

  cmd
    .command("list")
    .description("List configured plugins")
    .option("--json", "Emit JSON output")
    .action(async (opts: { readonly json?: boolean }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      if (opts.json || getGlobals().json) {
        deps.stdout.write(`${JSON.stringify(config.plugins, null, 2)}\n`);
        return;
      }
      const lines = Object.entries(config.plugins).map(
        ([name, entry]) => `${entry.enabled ? "[on] " : "[off]"} ${name} -> ${entry.specifier}`,
      );
      deps.stdout.write(`${lines.join("\n")}\n`);
    });
};
