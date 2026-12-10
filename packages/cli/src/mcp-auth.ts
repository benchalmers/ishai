import {
  deleteSecret,
  loadSecrets,
  saveSecret,
  type ConfigArea,
  type McpServerConfig,
} from "@ishai/config";
import {
  discoverOAuthMetadata,
  refreshOAuthToken,
  resolveMcpHeaders,
} from "@ishai/plugin-mcp";

export interface StoredOAuthMeta {
  readonly tokenEndpoint: string;
  readonly clientId: string;
  readonly expiresAt?: number;
}

const tokenKey = (name: string): string => `mcp:${name}:token`;
const refreshKey = (name: string): string => `mcp:${name}:refresh_token`;
const oauthMetaKey = (name: string): string => `mcp:${name}:oauth`;

export const saveMcpOAuthMeta = async (
  area: ConfigArea,
  serverName: string,
  meta: StoredOAuthMeta,
): Promise<void> => {
  await saveSecret(area, oauthMetaKey(serverName), JSON.stringify(meta));
};

export const clearMcpOAuthSecrets = async (
  area: ConfigArea,
  serverName: string,
): Promise<void> => {
  await deleteSecret(area, tokenKey(serverName));
  await deleteSecret(area, refreshKey(serverName));
  await deleteSecret(area, oauthMetaKey(serverName));
};

const parseOAuthMeta = (raw: string | undefined): StoredOAuthMeta | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredOAuthMeta>;
    if (typeof parsed.tokenEndpoint === "string" && typeof parsed.clientId === "string") {
      return {
        tokenEndpoint: parsed.tokenEndpoint,
        clientId: parsed.clientId,
        expiresAt: typeof parsed.expiresAt === "number" ? parsed.expiresAt : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
};

export const refreshMcpServerToken = async (params: {
  readonly area: ConfigArea;
  readonly serverName: string;
  readonly serverUrl: string;
}): Promise<boolean> => {
  const secrets = await loadSecrets(params.area);
  const refreshToken = secrets[refreshKey(params.serverName)];
  if (!refreshToken) return false;

  const storedMeta = parseOAuthMeta(secrets[oauthMetaKey(params.serverName)]);
  const tokenEndpoint =
    storedMeta?.tokenEndpoint ??
    (await discoverOAuthMetadata(params.serverUrl)).tokenEndpoint;
  const clientId = storedMeta?.clientId ?? "ishai";

  const refreshed = await refreshOAuthToken({
    tokenEndpoint,
    refreshToken,
    clientId,
  });

  await saveSecret(params.area, tokenKey(params.serverName), refreshed.accessToken);
  if (refreshed.refreshToken) {
    await saveSecret(params.area, refreshKey(params.serverName), refreshed.refreshToken);
  }
  await saveMcpOAuthMeta(params.area, params.serverName, {
    tokenEndpoint: refreshed.tokenEndpoint,
    clientId: refreshed.clientId,
    expiresAt: refreshed.expiresIn ? Date.now() + refreshed.expiresIn * 1000 : undefined,
  });
  return true;
};

export const prepareMcpConnection = async (params: {
  readonly area: ConfigArea;
  readonly serverName: string;
  readonly cfg: McpServerConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}): Promise<{
  readonly resolvedCfg: McpServerConfig;
  readonly onUnauthorized?: () => Promise<Readonly<Record<string, string>> | null>;
}> => {
  if (params.cfg.transport !== "http") {
    return { resolvedCfg: params.cfg };
  }

  const httpCfg = params.cfg;
  const initialSecrets = await loadSecrets(params.area);
  const meta = parseOAuthMeta(initialSecrets[oauthMetaKey(params.serverName)]);

  // Proactively refresh if token is expired or expiring within 60 seconds
  if (meta?.expiresAt && meta.expiresAt <= Date.now() + 60_000) {
    await refreshMcpServerToken({
      area: params.area,
      serverName: params.serverName,
      serverUrl: httpCfg.url,
    }).catch(() => undefined);
  }

  const currentSecrets = await loadSecrets(params.area);
  const resolvedCfg: McpServerConfig = {
    ...httpCfg,
    headers: resolveMcpHeaders(httpCfg.headers, { env: params.env, secrets: currentSecrets }),
  };

  const onUnauthorized = async (): Promise<Readonly<Record<string, string>> | null> => {
    const refreshed = await refreshMcpServerToken({
      area: params.area,
      serverName: params.serverName,
      serverUrl: httpCfg.url,
    }).catch(() => false);
    if (!refreshed) return null;

    const updatedSecrets = await loadSecrets(params.area);
    return (
      resolveMcpHeaders(httpCfg.headers, { env: params.env, secrets: updatedSecrets }) ??
      null
    );
  };

  return { resolvedCfg, onUnauthorized };
};
