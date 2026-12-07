import { existsSync } from "node:fs";
import {
  checkApiVersionCompatibility,
  MOLF_API_VERSION,
  MOLF_API_VERSION_HEADER,
  MOLF_CLIENT_API_VERSION_HEADER,
} from "@molf/engine";
import {
  deriveMcpOriginUrl,
  getConfigFileMode,
  getDefaultRunnerConfigPath,
  redactSecrets,
} from "./config";

export class DeviceCodeExchangeError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "DeviceCodeExchangeError";
    this.status = status;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export interface ExchangeDeviceCodeOptions {
  readonly mcpUrl: string;
  readonly code: string;
  readonly clientApiVersion?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export interface ExchangeDeviceCodeResult {
  readonly token: string;
  readonly tokenPrefix: string;
  readonly tokenId: string;
  readonly tokenName: string;
  readonly apiVersion?: string | undefined;
}

export type DoctorCheckStatus = "ok" | "warn" | "error";

export type DoctorCheckName =
  | "url"
  | "config_permissions"
  | "mcp_health"
  | "api_version"
  | "auth";

export interface DoctorCheck {
  readonly name: DoctorCheckName;
  readonly status: DoctorCheckStatus;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>> | undefined;
}

export interface DoctorReport {
  readonly ok: boolean;
  readonly mcpUrl: string;
  readonly clientApiVersion: string;
  readonly checks: readonly DoctorCheck[];
}

export interface DiagnoseConnectionOptions {
  readonly mcpUrl: string;
  readonly token?: string | undefined;
  readonly configPath?: string | undefined;
  readonly clientApiVersion?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJsonRecord(
  response: Response,
): Promise<Record<string, unknown> | null> {
  try {
    const text = await response.text();
    if (text.trim().length === 0) {
      return null;
    }
    const parsed: unknown = JSON.parse(text);
    return isPlainRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function getStringField(
  obj: Record<string, unknown> | null,
  key: string,
): string | undefined {
  if (obj === null) {
    return undefined;
  }
  const value = obj[key];
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

export async function exchangeDeviceCodeViaMcp(
  options: ExchangeDeviceCodeOptions,
): Promise<ExchangeDeviceCodeResult> {
  const clientApiVersion = options.clientApiVersion ?? MOLF_API_VERSION;
  const fetchFn = options.fetchImpl ?? fetch;
  const exchangeUrl = `${deriveMcpOriginUrl(options.mcpUrl)}/auth/exchange`;
  const trimmedCode = options.code.trim();

  const response = await fetchFn(exchangeUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [MOLF_CLIENT_API_VERSION_HEADER]: clientApiVersion,
    },
    body: JSON.stringify({ code: trimmedCode }),
  });

  const serverApiVersion = response.headers.get(MOLF_API_VERSION_HEADER);
  if (serverApiVersion !== null && serverApiVersion.trim().length > 0) {
    const compat = checkApiVersionCompatibility(
      clientApiVersion,
      serverApiVersion,
    );
    if (compat.kind === "incompatible") {
      throw new DeviceCodeExchangeError(
        426,
        "API_VERSION_MISMATCH",
        compat.message,
        {
          clientVersion: compat.clientVersion,
          serverVersion: compat.serverVersion,
          reason: compat.reason,
        },
      );
    }
  }

  const body = await readJsonRecord(response);

  if (!response.ok) {
    const code =
      getStringField(body, "code") ??
      (response.status === 426
        ? "API_VERSION_MISMATCH"
        : `HTTP_${response.status}`);
    const rawMessage =
      getStringField(body, "message") ??
      `Device code exchange failed with HTTP ${response.status}`;
    const details = body !== null ? body.details : undefined;
    throw new DeviceCodeExchangeError(
      response.status,
      code,
      redactSecrets(rawMessage, [trimmedCode]),
      details,
    );
  }

  const token = getStringField(body, "token");
  if (token === undefined) {
    throw new DeviceCodeExchangeError(
      502,
      "INVALID_EXCHANGE_RESPONSE",
      "Exchange response did not include a valid token string",
    );
  }

  const metadata =
    body !== null && isPlainRecord(body.metadata) ? body.metadata : null;
  const tokenPrefix =
    getStringField(body, "tokenPrefix") ??
    getStringField(metadata, "tokenPrefix") ??
    token.slice(0, 12);
  const tokenId =
    getStringField(body, "tokenId") ?? getStringField(metadata, "id") ?? "";
  const tokenName =
    getStringField(body, "tokenName") ?? getStringField(metadata, "name") ?? "";
  const apiVersion =
    getStringField(body, "apiVersion") ??
    (serverApiVersion !== null && serverApiVersion.trim().length > 0
      ? serverApiVersion.trim()
      : undefined);

  return {
    token,
    tokenPrefix,
    tokenId,
    tokenName,
    ...(apiVersion !== undefined ? { apiVersion } : {}),
  };
}

function checkUrl(mcpUrl: string): {
  readonly check: DoctorCheck;
  readonly valid: boolean;
} {
  let parsed: URL;
  try {
    parsed = new URL(mcpUrl);
  } catch {
    return {
      valid: false,
      check: {
        name: "url",
        status: "error",
        message: `Invalid MCP URL: ${mcpUrl}`,
      },
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      valid: false,
      check: {
        name: "url",
        status: "error",
        message: `Unsupported MCP URL protocol "${parsed.protocol}" (expected http: or https:)`,
        details: { protocol: parsed.protocol },
      },
    };
  }

  if (!parsed.pathname.endsWith("/mcp")) {
    return {
      valid: true,
      check: {
        name: "url",
        status: "warn",
        message: `MCP URL pathname "${parsed.pathname}" does not end with "/mcp"`,
        details: { pathname: parsed.pathname },
      },
    };
  }

  return {
    valid: true,
    check: {
      name: "url",
      status: "ok",
      message: `MCP URL is valid (${parsed.origin}${parsed.pathname})`,
      details: { origin: parsed.origin, pathname: parsed.pathname },
    },
  };
}

function checkConfigPermissions(
  configPath: string | undefined,
  token: string | undefined,
): DoctorCheck {
  const effectivePath = configPath ?? getDefaultRunnerConfigPath();
  if (existsSync(effectivePath)) {
    const mode = getConfigFileMode(effectivePath);
    const modeOctal = mode.toString(8).padStart(3, "0");
    if ((mode & 0o077) !== 0) {
      return {
        name: "config_permissions",
        status: "error",
        message: `Config file ${effectivePath} has insecure permissions ${modeOctal}; expected 0600`,
        details: { configPath: effectivePath, mode: modeOctal },
      };
    }
    return {
      name: "config_permissions",
      status: "ok",
      message: `Config file ${effectivePath} has secure permissions (${modeOctal})`,
      details: { configPath: effectivePath, mode: modeOctal },
    };
  }

  if (token !== undefined && token.trim().length > 0) {
    return {
      name: "config_permissions",
      status: "ok",
      message: "Using environment or CLI token",
      details: { configPath: effectivePath, exists: false },
    };
  }

  return {
    name: "config_permissions",
    status: "warn",
    message: `Config file not found at ${effectivePath}`,
    details: { configPath: effectivePath, exists: false },
  };
}

function extractMcpVersion(
  body: Record<string, unknown> | null,
): string | undefined {
  return getStringField(body, "mcpVersion");
}

function extractUpstreamApiVersion(
  response: Response,
  body: Record<string, unknown> | null,
): string | undefined {
  if (body !== null && isPlainRecord(body.upstream)) {
    const fromUpstream = getStringField(body.upstream, "apiVersion");
    if (fromUpstream !== undefined) {
      return fromUpstream;
    }
  }
  const direct = getStringField(body, "apiVersion");
  if (direct !== undefined) {
    return direct;
  }
  const fromHeader = response.headers.get(MOLF_API_VERSION_HEADER);
  if (fromHeader !== null && fromHeader.trim().length > 0) {
    return fromHeader.trim();
  }
  return undefined;
}

async function checkMcpHealthAndVersion(options: {
  readonly mcpUrl: string;
  readonly clientApiVersion: string;
  readonly token: string | undefined;
  readonly fetchFn: typeof fetch;
}): Promise<{
  readonly healthCheck: DoctorCheck;
  readonly versionCheck: DoctorCheck;
}> {
  const healthUrl = `${deriveMcpOriginUrl(options.mcpUrl)}/health?checkApi=1`;
  let response: Response;
  try {
    response = await options.fetchFn(healthUrl, {
      method: "GET",
      headers: {
        [MOLF_CLIENT_API_VERSION_HEADER]: options.clientApiVersion,
      },
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactSecrets(rawMsg, [options.token]);
    return {
      healthCheck: {
        name: "mcp_health",
        status: "error",
        message: `MCP server is unreachable at ${healthUrl}: ${safeMsg}`,
        details: { healthUrl },
      },
      versionCheck: {
        name: "api_version",
        status: "error",
        message: "API version check skipped because MCP server is unreachable",
        details: { clientVersion: options.clientApiVersion },
      },
    };
  }

  const body = await readJsonRecord(response);
  const mcpVersion = extractMcpVersion(body);
  const upstreamApiVersion = extractUpstreamApiVersion(response, body);
  const errorCode = getStringField(body, "code");

  const healthDetails: Record<string, unknown> = {
    healthUrl,
    status: response.status,
    ...(mcpVersion !== undefined ? { mcpVersion } : {}),
    ...(upstreamApiVersion !== undefined
      ? { apiVersion: upstreamApiVersion }
      : {}),
  };

  let healthCheck: DoctorCheck;
  if (response.ok || response.status === 426) {
    healthCheck = {
      name: "mcp_health",
      status: "ok",
      message:
        mcpVersion !== undefined
          ? `MCP server reachable (mcpVersion=${mcpVersion})`
          : `MCP server reachable (HTTP ${response.status})`,
      details: healthDetails,
    };
  } else {
    const rawBodyMessage = getStringField(body, "message");
    healthCheck = {
      name: "mcp_health",
      status: "error",
      message:
        rawBodyMessage !== undefined
          ? redactSecrets(
              `MCP health check failed (HTTP ${response.status}): ${rawBodyMessage}`,
              [options.token],
            )
          : `MCP health check failed with HTTP ${response.status}`,
      details: healthDetails,
    };
  }

  let versionCheck: DoctorCheck;
  if (upstreamApiVersion !== undefined) {
    const compat = checkApiVersionCompatibility(
      options.clientApiVersion,
      upstreamApiVersion,
    );
    if (compat.kind === "incompatible") {
      versionCheck = {
        name: "api_version",
        status: "error",
        message: compat.message,
        details: {
          code: "API_VERSION_MISMATCH",
          reason: compat.reason,
          clientVersion: compat.clientVersion,
          serverVersion: compat.serverVersion,
          ...(mcpVersion !== undefined ? { mcpVersion } : {}),
        },
      };
    } else if (
      response.status === 426 ||
      errorCode === "API_VERSION_MISMATCH"
    ) {
      versionCheck = {
        name: "api_version",
        status: "error",
        message:
          getStringField(body, "message") ??
          "Server reported API_VERSION_MISMATCH",
        details: {
          code: "API_VERSION_MISMATCH",
          clientVersion: options.clientApiVersion,
          serverVersion: upstreamApiVersion,
          ...(mcpVersion !== undefined ? { mcpVersion } : {}),
        },
      };
    } else {
      versionCheck = {
        name: "api_version",
        status: "ok",
        message: `API version compatible (client=${compat.clientVersion}, server=${compat.serverVersion})`,
        details: {
          clientVersion: compat.clientVersion,
          serverVersion: compat.serverVersion,
          ...(mcpVersion !== undefined ? { mcpVersion } : {}),
        },
      };
    }
  } else if (response.status === 426 || errorCode === "API_VERSION_MISMATCH") {
    versionCheck = {
      name: "api_version",
      status: "error",
      message:
        getStringField(body, "message") ??
        "Server reported API_VERSION_MISMATCH",
      details: {
        code: "API_VERSION_MISMATCH",
        clientVersion: options.clientApiVersion,
        ...(mcpVersion !== undefined ? { mcpVersion } : {}),
      },
    };
  } else {
    versionCheck = {
      name: "api_version",
      status: "warn",
      message: `Server did not report ${MOLF_API_VERSION_HEADER}`,
      details: {
        clientVersion: options.clientApiVersion,
        ...(mcpVersion !== undefined ? { mcpVersion } : {}),
      },
    };
  }

  return { healthCheck, versionCheck };
}

async function checkAuth(options: {
  readonly mcpUrl: string;
  readonly token: string | undefined;
  readonly clientApiVersion: string;
  readonly fetchFn: typeof fetch;
}): Promise<DoctorCheck> {
  const token = options.token?.trim();
  if (token === undefined || token.length === 0) {
    return {
      name: "auth",
      status: "error",
      message:
        "No bearer token configured. Run `npx @molf/runner init --code <CODE>` or `pnpm --filter @molf/runner init --code <CODE>`, or set MOLF_TOKEN.",
    };
  }

  let response: Response;
  try {
    response = await options.fetchFn(options.mcpUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        [MOLF_CLIENT_API_VERSION_HEADER]: options.clientApiVersion,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "molf-doctor", version: "0.1.0" },
        },
      }),
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      name: "auth",
      status: "error",
      message: `MCP auth probe failed: ${redactSecrets(rawMsg, [token])}`,
    };
  }

  try {
    if (response.status === 401) {
      return {
        name: "auth",
        status: "error",
        message: "Bearer token rejected (HTTP 401: invalid or revoked token)",
        details: { status: 401 },
      };
    }

    if (response.status === 426) {
      const body = await readJsonRecord(response);
      const rawMsg = getStringField(body, "message") ?? "API_VERSION_MISMATCH";
      return {
        name: "auth",
        status: "error",
        message: redactSecrets(rawMsg, [token]),
        details: { status: 426, code: "API_VERSION_MISMATCH" },
      };
    }

    if (response.ok) {
      return {
        name: "auth",
        status: "ok",
        message: "Bearer token accepted by MCP server",
        details: { status: response.status },
      };
    }

    return {
      name: "auth",
      status: "error",
      message: `Unexpected MCP auth probe response: HTTP ${response.status}`,
      details: { status: response.status },
    };
  } finally {
    await response.body?.cancel().catch(() => {});
  }
}

export async function diagnoseConnection(
  options: DiagnoseConnectionOptions,
): Promise<DoctorReport> {
  const clientApiVersion = options.clientApiVersion ?? MOLF_API_VERSION;
  const fetchFn = options.fetchImpl ?? fetch;

  const urlResult = checkUrl(options.mcpUrl);
  const permissionsCheck = checkConfigPermissions(
    options.configPath,
    options.token,
  );

  if (!urlResult.valid) {
    const checks: DoctorCheck[] = [
      urlResult.check,
      permissionsCheck,
      {
        name: "mcp_health",
        status: "error",
        message: "Skipped because MCP URL is invalid",
      },
      {
        name: "api_version",
        status: "error",
        message: "Skipped because MCP URL is invalid",
        details: { clientVersion: clientApiVersion },
      },
      {
        name: "auth",
        status: "error",
        message: "Skipped because MCP URL is invalid",
      },
    ];
    return {
      ok: false,
      mcpUrl: options.mcpUrl,
      clientApiVersion,
      checks,
    };
  }

  const [{ healthCheck, versionCheck }, authCheck] = await Promise.all([
    checkMcpHealthAndVersion({
      mcpUrl: options.mcpUrl,
      clientApiVersion,
      token: options.token,
      fetchFn,
    }),
    checkAuth({
      mcpUrl: options.mcpUrl,
      token: options.token,
      clientApiVersion,
      fetchFn,
    }),
  ]);

  const checks: readonly DoctorCheck[] = [
    urlResult.check,
    permissionsCheck,
    healthCheck,
    versionCheck,
    authCheck,
  ];

  return {
    ok: checks.every((check) => check.status !== "error"),
    mcpUrl: options.mcpUrl,
    clientApiVersion,
    checks,
  };
}
