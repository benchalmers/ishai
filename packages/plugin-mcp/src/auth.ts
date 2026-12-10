import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { resolveSecret, type SecretsMap } from "@ishai/config";

export interface PkcePair {
  readonly verifier: string;
  readonly challenge: string;
}

export interface OAuthMetadata {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint?: string;
}

export interface OAuthTokenResult {
  readonly accessToken: string;
  readonly tokenType: string;
  readonly refreshToken?: string;
  readonly expiresIn?: number;
  readonly tokenEndpoint: string;
  readonly clientId: string;
}

export interface RefreshOAuthTokenParams {
  readonly tokenEndpoint: string;
  readonly refreshToken: string;
  readonly clientId: string;
}

export interface OAuthLoginOptions {
  readonly serverUrl: string;
  readonly clientId?: string;
  readonly scope?: string;
  readonly authUrl?: string;
  readonly tokenUrl?: string;
  readonly port?: number;
  readonly timeoutMs?: number;
  readonly onAuthUrl: (url: string) => void | Promise<void>;
}

const base64Url = (buf: Buffer): string =>
  buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const generatePkcePair = (): PkcePair => {
  const verifier = base64Url(randomBytes(32));
  const challenge = base64Url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
};

export const resolveMcpHeaders = (
  headers: Readonly<Record<string, string>> | undefined,
  context: {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly secrets: SecretsMap;
  },
): Readonly<Record<string, string>> | undefined => {
  if (!headers) return undefined;
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => {
      const bearerMatch = /^(Bearer\s+)((?:env|secret):.+)$/i.exec(value);
      if (bearerMatch) {
        const resolved = resolveSecret(bearerMatch[2], context) ?? "";
        return [key, `${bearerMatch[1]}${resolved}`];
      }
      if (value.startsWith("env:") || value.startsWith("secret:")) {
        return [key, resolveSecret(value, context) ?? ""];
      }
      return [key, value];
    }),
  );
};

const fetchJsonIfOk = async (url: string): Promise<Record<string, unknown> | null> => {
  try {
    const res = await fetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
};

export const discoverOAuthMetadata = async (
  serverUrl: string,
): Promise<OAuthMetadata> => {
  const origin = new URL(serverUrl).origin;
  const protectedRes = await fetchJsonIfOk(
    `${origin}/.well-known/oauth-protected-resource`,
  );

  const authServers = protectedRes?.authorization_servers;
  const authBase =
    Array.isArray(authServers) && typeof authServers[0] === "string"
      ? authServers[0].replace(/\/+$/, "")
      : origin;

  const meta = await fetchJsonIfOk(
    `${authBase}/.well-known/oauth-authorization-server`,
  );

  const authorizationEndpoint = meta?.authorization_endpoint;
  const tokenEndpoint = meta?.token_endpoint;

  if (typeof authorizationEndpoint !== "string" || typeof tokenEndpoint !== "string") {
    throw new Error(
      `Could not discover OAuth endpoints for ${serverUrl}. Pass --auth-url and --token-url, or use --token <bearer-token>.`,
    );
  }

  return {
    authorizationEndpoint,
    tokenEndpoint,
    registrationEndpoint:
      typeof meta?.registration_endpoint === "string"
        ? meta.registration_endpoint
        : undefined,
  };
};

export const registerDynamicClient = async (
  registrationEndpoint: string,
  redirectUri: string,
): Promise<string> => {
  const res = await fetch(registrationEndpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "ishai",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  if (!res.ok) {
    throw new Error(`OAuth dynamic client registration failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { readonly client_id?: string };
  if (!data.client_id) {
    throw new Error("OAuth registration response did not include client_id");
  }
  return data.client_id;
};

export const runOAuthLoginFlow = async (
  options: OAuthLoginOptions,
): Promise<OAuthTokenResult> => {
  const metadata: OAuthMetadata =
    options.authUrl && options.tokenUrl
      ? { authorizationEndpoint: options.authUrl, tokenEndpoint: options.tokenUrl }
      : await discoverOAuthMetadata(options.serverUrl);

  const pkce = generatePkcePair();
  const state = base64Url(randomBytes(16));
  const timeoutMs = options.timeoutMs ?? 120_000;

  let resolveCode!: (code: string) => void;
  let rejectCode!: (err: Error) => void;
  const codePromise = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  codePromise.catch(() => undefined);

  const callbackServer = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname !== "/callback") {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const err = reqUrl.searchParams.get("error");
    const returnedState = reqUrl.searchParams.get("state");
    const code = reqUrl.searchParams.get("code");

    if (err) {
      res.writeHead(400, { "content-type": "text/plain" });
      res.end(`Authorization failed: ${err}`);
      rejectCode(new Error(`OAuth authorization failed: ${err}`));
      return;
    }

    if (!code || returnedState !== state) {
      res.writeHead(400, { "content-type": "text/plain" });
      res.end("Invalid OAuth callback state or missing code.");
      rejectCode(new Error("Invalid OAuth callback state or missing code."));
      return;
    }

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<h1>ishai MCP Login Complete</h1><p>You can close this tab and return to your terminal.</p>");
    resolveCode(code);
  });

  await new Promise<void>((resolve) =>
    callbackServer.listen(options.port ?? 0, "127.0.0.1", resolve),
  );
  const { port } = callbackServer.address() as AddressInfo;
  const redirectUri = `http://127.0.0.1:${port}/callback`;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const clientId =
      options.clientId ??
      (metadata.registrationEndpoint
        ? await registerDynamicClient(metadata.registrationEndpoint, redirectUri)
        : "ishai");

    const authUrl = new URL(metadata.authorizationEndpoint);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("code_challenge", pkce.challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", state);
    if (options.scope) authUrl.searchParams.set("scope", options.scope);

    await options.onAuthUrl(authUrl.toString());

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for OAuth callback after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
    });

    const code = await Promise.race([codePromise, timeoutPromise]);

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: pkce.verifier,
    });

    const tokenRes = await fetch(metadata.tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!tokenRes.ok) {
      throw new Error(`OAuth token exchange failed (HTTP ${tokenRes.status}): ${await tokenRes.text()}`);
    }

    const tokenJson = (await tokenRes.json()) as {
      readonly access_token?: string;
      readonly token_type?: string;
      readonly refresh_token?: string;
      readonly expires_in?: number;
    };

    if (!tokenJson.access_token) {
      throw new Error("OAuth token response did not include access_token");
    }

    return {
      accessToken: tokenJson.access_token,
      tokenType: tokenJson.token_type ?? "Bearer",
      refreshToken: tokenJson.refresh_token,
      expiresIn: tokenJson.expires_in,
      tokenEndpoint: metadata.tokenEndpoint,
      clientId,
    };
  } finally {
    if (timer) clearTimeout(timer);
    await new Promise<void>((resolve) => callbackServer.close(() => resolve()));
  }
};

export const refreshOAuthToken = async (
  params: RefreshOAuthTokenParams,
): Promise<OAuthTokenResult> => {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: params.refreshToken,
    client_id: params.clientId,
  });

  const tokenRes = await fetch(params.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!tokenRes.ok) {
    throw new Error(
      `OAuth token refresh failed (HTTP ${tokenRes.status}): ${await tokenRes.text()}`,
    );
  }

  const tokenJson = (await tokenRes.json()) as {
    readonly access_token?: string;
    readonly token_type?: string;
    readonly refresh_token?: string;
    readonly expires_in?: number;
  };

  if (!tokenJson.access_token) {
    throw new Error("OAuth refresh response did not include access_token");
  }

  return {
    accessToken: tokenJson.access_token,
    tokenType: tokenJson.token_type ?? "Bearer",
    refreshToken: tokenJson.refresh_token,
    expiresIn: tokenJson.expires_in,
    tokenEndpoint: params.tokenEndpoint,
    clientId: params.clientId,
  };
};
