import type { Command } from "commander";
import {
  createConfigArea,
  getConfigValue,
  loadConfig,
  saveConfig,
  setConfigValue,
  unsetConfigValue,
} from "@cliai/config";
import { parseScalarValue } from "../io.js";
import { CLI_MESSAGES } from "../messages.js";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

export const registerConfigCommands = (
  program: Command,
  deps: CliRuntimeDeps,
  getGlobals: () => GlobalCliOptions,
): void => {
  const cmd = program.command("config").description(CLI_MESSAGES.configDesc);

  const openArea = () =>
    createConfigArea({
      configDir: getGlobals().config,
      homeDir: deps.homeDir,
      env: deps.env,
    });

  cmd
    .command("path")
    .description("Print the active hconfig directory path")
    .action(async () => {
      const area = await openArea();
      deps.stdout.write(`${area.currentDir}\n`);
    });

  cmd
    .command("list")
    .description("Print the full resolved configuration")
    .action(async () => {
      const area = await openArea();
      const config = await loadConfig(area);
      deps.stdout.write(`${JSON.stringify(config, null, 2)}\n`);
    });

  cmd
    .command("get <key>")
    .description("Read a config value by dot path")
    .action(async (key: string) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const val = getConfigValue(config, key);
      if (val === undefined) return;
      const out = typeof val === "string" ? val : JSON.stringify(val, null, 2);
      deps.stdout.write(`${out}\n`);
    });

  cmd
    .command("set <key> <value>")
    .description("Set a config value by dot path")
    .action(async (key: string, value: string) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const updated = setConfigValue(config, key, parseScalarValue(value));
      await saveConfig(area, updated);
    });

  cmd
    .command("unset <key>")
    .description("Remove a config value by dot path")
    .action(async (key: string) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const updated = unsetConfigValue(config, key);
      await saveConfig(area, updated);
    });
};
