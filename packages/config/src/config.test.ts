import { describe, expect, it } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_CONFIG,
  createConfigArea,
  deleteSecret,
  getConfigValue,
  loadConfig,
  loadSecrets,
  resolveSecret,
  saveConfig,
  saveSecret,
  setConfigValue,
  unsetConfigValue,
} from "./index.js";

const makeTempDir = async (): Promise<string> =>
  mkdtemp(join(tmpdir(), "ishai-config-test-"));

describe("@ishai/config", () => {
  it("returns default config when no config file exists yet", async () => {
    const dir = await makeTempDir();
    try {
      const area = await createConfigArea({ configDir: join(dir, ".ishai") });
      const config = await loadConfig(area);
      expect(config.tools.defaultPolicy).toBe("ask");
      expect(config.tools.policy.read).toBe("allow");
      expect(config.ui.nonInteractiveQuestionMode).toBe("decide");
      expect(config.prompts.systemTemplate).toContain("{{agents_md}}");
      expect(config.prompts.systemTemplate).toContain("{{skills}}");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("persists and reloads config via hconfig in the config area", async () => {
    const dir = await makeTempDir();
    try {
      const area = await createConfigArea({ configDir: join(dir, ".ishai") });
      const updated = setConfigValue(DEFAULT_CONFIG, "defaultProvider", "bifrost");
      const withModel = setConfigValue(updated, "defaultModel", "gpt-4o");
      await saveConfig(area, withModel);

      const reloaded = await loadConfig(area);
      expect(reloaded.defaultProvider).toBe("bifrost");
      expect(reloaded.defaultModel).toBe("gpt-4o");
      expect(area.stateDir).toBe(join(dir, ".ishai", ".ishai", "state"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("supports immutable dot-path get, set, and unset without mutating input", () => {
    const original = DEFAULT_CONFIG;
    const next = setConfigValue(original, "tools.policy.bash", "allow");
    expect(getConfigValue(original, "tools.policy.bash")).toBe("ask");
    expect(getConfigValue(next, "tools.policy.bash")).toBe("allow");

    const removed = unsetConfigValue(next, "tools.policy.bash");
    expect(getConfigValue(removed, "tools.policy.bash")).toBeUndefined();
    expect(getConfigValue(next, "tools.policy.bash")).toBe("allow");
  });

  it("stores and resolves secrets from env: references, secret: references, and literals", async () => {
    const dir = await makeTempDir();
    try {
      const area = await createConfigArea({ configDir: join(dir, ".ishai") });
      await saveSecret(area, "bifrost", "sk-secret-123");
      const secrets = await loadSecrets(area);

      expect(secrets.bifrost).toBe("sk-secret-123");
      expect(
        resolveSecret("env:MY_API_KEY", {
          env: { MY_API_KEY: "from-env" },
          secrets,
        }),
      ).toBe("from-env");
      expect(
        resolveSecret("secret:bifrost", {
          env: {},
          secrets,
        }),
      ).toBe("sk-secret-123");
      expect(resolveSecret("raw-key", { env: {}, secrets })).toBe("raw-key");

      const info = await stat(join(dir, ".ishai", ".ishai", "secrets.json"));
      expect(info.isFile()).toBe(true);

      const afterDelete = await deleteSecret(area, "bifrost");
      expect(afterDelete.bifrost).toBeUndefined();
      expect(resolveSecret(undefined, { env: {}, secrets: {} })).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("inherits settings from parent hconfig levels when using a child scope", async () => {
    const dir = await makeTempDir();
    try {
      const rootArea = await createConfigArea({ configDir: join(dir, ".ishai") });
      const rootConfig = setConfigValue(DEFAULT_CONFIG, "defaultProvider", "bifrost");
      await saveConfig(rootArea, rootConfig);

      const childArea = await createConfigArea({
        configDir: join(dir, ".ishai", "work"),
      });
      const inherited = await loadConfig(childArea);
      expect(inherited.defaultProvider).toBe("bifrost");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("uses HCONFIG_DIR natively and falls back to ~/.hconfig instead of ~/.ishai/.ishai", async () => {
    const dir = await makeTempDir();
    try {
      const hconfigScope = join(dir, ".hconfig", "work");
      const envArea = await createConfigArea({
        homeDir: dir,
        env: { HCONFIG_DIR: hconfigScope },
      });
      expect(envArea.currentDir).toBe(hconfigScope);
      expect(envArea.rootDir).toBe(join(dir, ".hconfig"));
      expect(envArea.stateDir).toBe(join(hconfigScope, ".ishai", "state"));

      await saveConfig(envArea, setConfigValue(DEFAULT_CONFIG, "defaultModel", "gpt-4o"));
      const cfgFile = await stat(join(hconfigScope, ".ishai", "config.json"));
      expect(cfgFile.isFile()).toBe(true);

      const fallbackArea = await createConfigArea({
        homeDir: dir,
        env: {},
      });
      expect(fallbackArea.currentDir).toBe(join(dir, ".hconfig", ".root"));
      expect(fallbackArea.stateDir).toBe(join(dir, ".hconfig", ".root", ".ishai", "state"));
      const ishaiDir = await stat(join(dir, ".hconfig", ".root", ".ishai"));
      expect(ishaiDir.isDirectory()).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("provides config defaults for all CLI options (tools.yolo/auto/readonly, cli flags, agent, webui)", () => {
    expect(DEFAULT_CONFIG.tools.yolo).toBe(false);
    expect(DEFAULT_CONFIG.tools.auto).toBe(false);
    expect(DEFAULT_CONFIG.tools.readonly).toBe(false);
    expect(DEFAULT_CONFIG.cli).toEqual({
      quiet: false,
      verbose: false,
      debug: false,
      format: false,
      json: false,
      jsonl: false,
    });
    expect(DEFAULT_CONFIG.agent.newSession).toBe(false);
    expect(DEFAULT_CONFIG.agent.autonomous).toBe(false);
    expect(DEFAULT_CONFIG.webui.enabled).toBe(false);
  });

  it("rejects unknown config keys on save while allowing dynamic record maps", async () => {
    const dir = await makeTempDir();
    try {
      const area = await createConfigArea({ configDir: join(dir, ".ishai") });
      const badTop = setConfigValue(DEFAULT_CONFIG, "nonexistent", true);
      await expect(saveConfig(area, badTop)).rejects.toThrow(/unknown config key.*nonexistent/i);

      const badNested = setConfigValue(DEFAULT_CONFIG, "tools.yoolo", true);
      await expect(saveConfig(area, badNested)).rejects.toThrow(/unknown config key.*tools\.yoolo/i);

      // Dynamic record maps like tools.policy.<tool> remain valid
      const validPolicy = setConfigValue(DEFAULT_CONFIG, "tools.policy.custom_tool", "allow");
      const saved = await saveConfig(area, validPolicy);
      expect(saved.tools.policy.custom_tool).toBe("allow");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
