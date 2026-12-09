import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import type { ConfigArea } from "./area.js";

const SecretsSchema = z.record(z.string());

export type SecretsMap = Readonly<Record<string, string>>;

const getSecretsPath = (area: ConfigArea): string =>
  join(area.rootDir, "secrets.json");

export const loadSecrets = async (area: ConfigArea): Promise<SecretsMap> => {
  try {
    const raw = await readFile(getSecretsPath(area), "utf8");
    return SecretsSchema.parse(JSON.parse(raw));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return {};
    throw error;
  }
};

export const saveSecret = async (
  area: ConfigArea,
  key: string,
  value: string,
): Promise<SecretsMap> => {
  const existing = await loadSecrets(area);
  const updated: SecretsMap = { ...existing, [key]: value };
  const filePath = getSecretsPath(area);
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(updated, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await chmod(filePath, 0o600).catch(() => undefined);
  return updated;
};

export const deleteSecret = async (
  area: ConfigArea,
  key: string,
): Promise<SecretsMap> => {
  const existing = await loadSecrets(area);
  const updated: SecretsMap = Object.fromEntries(
    Object.entries(existing).filter(([k]) => k !== key),
  );
  const filePath = getSecretsPath(area);
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(updated, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return updated;
};

export const resolveSecret = (
  raw: string | undefined,
  context: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly secrets: SecretsMap;
  },
): string | undefined => {
  if (!raw) return undefined;
  if (raw.startsWith("env:")) {
    const envName = raw.slice("env:".length).trim();
    return context.env[envName];
  }
  if (raw.startsWith("secret:")) {
    const secretKey = raw.slice("secret:".length).trim();
    return context.secrets[secretKey];
  }
  return raw;
};
