import { createHConfig, type HConfigClient } from "@hconfig/core";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { ZodError } from "zod";
import { IshaiConfigSchema, DEFAULT_CONFIG, type IshaiConfig } from "./schema.js";

const formatConfigValidationError = (error: ZodError): string =>
  error.issues
    .map((issue) => {
      const prefix = issue.path.length > 0 ? `${issue.path.join(".")}.` : "";
      if (issue.code === "unrecognized_keys") {
        const keys = issue.keys.map((k) => `"${prefix}${k}"`).join(", ");
        return `Unknown config key: ${keys}`;
      }
      const pathLabel = issue.path.length > 0 ? issue.path.join(".") : "<root>";
      return `Invalid config value at "${pathLabel}": ${issue.message}`;
    })
    .join("; ");

const CONFIG_LOGICAL_PATH = ".ishai/config.json";

export interface ConfigArea {
  readonly currentDir: string;
  readonly rootDir: string;
  readonly stateDir: string;
  readonly hconfig: HConfigClient;
}

export interface CreateConfigAreaOptions {
  readonly configDir?: string;
  readonly homeDir?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

const hasDotAncestor = (targetDir: string): boolean => {
  const walk = (dir: string): boolean => {
    const name = basename(dir);
    if (name.startsWith(".") && name !== "." && name !== "..") return true;
    const parent = dirname(dir);
    if (parent === dir) return false;
    return walk(parent);
  };
  return walk(resolve(targetDir));
};

const ensureDotScopedDir = (rawDir: string): string => {
  const resolved = resolve(rawDir);
  return hasDotAncestor(resolved) ? resolved : join(resolved, ".hconfig");
};

export const createConfigArea = async (
  options: CreateConfigAreaOptions = {},
): Promise<ConfigArea> => {
  const home = options.homeDir ?? homedir();
  const envSource = options.env ?? process.env;
  const envDir = envSource.ISHAI_CONFIG_DIR ?? envSource.HCONFIG_DIR;
  const rawDir = options.configDir ?? envDir ?? join(home, ".hconfig", ".root");
  const currentDir = ensureDotScopedDir(rawDir);

  await mkdir(currentDir, { recursive: true });
  const hconfig = createHConfig({ dir: currentDir });
  const ctx = await hconfig.getContext();
  const stateDir = join(ctx.currentDir, ".ishai", "state");
  await mkdir(stateDir, { recursive: true });

  return {
    currentDir: ctx.currentDir,
    rootDir: ctx.rootDir,
    stateDir,
    hconfig,
  };
};

export const loadConfig = async (area: ConfigArea): Promise<IshaiConfig> => {
  try {
    const raw = await area.hconfig.readTextFile(CONFIG_LOGICAL_PATH);
    const parsed: unknown = JSON.parse(raw);
    return IshaiConfigSchema.parse(parsed);
  } catch (error) {
    const tag = (error as { readonly _tag?: string })?._tag;
    const message = error instanceof Error ? error.message : String(error);
    if (tag === "ConfigNotFoundError" || message.includes("ConfigNotFoundError") || message.includes("ENOENT") || message.includes("not found")) {
      return DEFAULT_CONFIG;
    }
    throw error;
  }
};

export const saveConfig = async (
  area: ConfigArea,
  config: IshaiConfig,
): Promise<IshaiConfig> => {
  const result = IshaiConfigSchema.safeParse(config);
  if (!result.success) {
    throw new Error(formatConfigValidationError(result.error));
  }
  const validated = result.data;
  await area.hconfig.writeFile(
    CONFIG_LOGICAL_PATH,
    `${JSON.stringify(validated, null, 2)}\n`,
  );
  return validated;
};
