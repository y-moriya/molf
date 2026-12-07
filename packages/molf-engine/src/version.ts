export const MOLF_API_VERSION = "1.0";
export const MOLF_MCP_VERSION = "0.2.0";
export const MOLF_API_VERSION_HEADER = "X-Molf-Api-Version";
export const MOLF_CLIENT_API_VERSION_HEADER = "X-Molf-Client-Api-Version";

export interface ParsedApiVersion {
  readonly major: number;
  readonly minor: number;
}

export type ApiVersionIncompatibilityReason =
  | "major_mismatch"
  | "server_too_old"
  | "invalid_version";

export type ApiVersionCheckResult =
  | {
      readonly kind: "compatible";
      readonly serverVersion: string;
      readonly clientVersion: string;
    }
  | {
      readonly kind: "incompatible";
      readonly serverVersion: string;
      readonly clientVersion: string;
      readonly reason: ApiVersionIncompatibilityReason;
      readonly message: string;
    };

const API_VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function parseApiVersion(raw: string): ParsedApiVersion | null {
  const trimmed = raw.trim();
  const match = API_VERSION_RE.exec(trimmed);
  if (match === null) {
    return null;
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor)) {
    return null;
  }
  return { major, minor };
}

export function checkApiVersionCompatibility(
  clientVersion: string,
  serverVersion: string,
): ApiVersionCheckResult {
  const trimmedClient = clientVersion.trim();
  const trimmedServer = serverVersion.trim();
  const parsedClient = parseApiVersion(trimmedClient);
  const parsedServer = parseApiVersion(trimmedServer);

  if (parsedClient === null || parsedServer === null) {
    return {
      kind: "incompatible",
      serverVersion: trimmedServer,
      clientVersion: trimmedClient,
      reason: "invalid_version",
      message: `API version format is invalid (client=${trimmedClient || "empty"}, server=${trimmedServer || "empty"}). Expected "<major>.<minor>" (example: ${MOLF_API_VERSION}). Update molf-mcp and molf-api to matching versions.`,
    };
  }

  if (parsedClient.major !== parsedServer.major) {
    return {
      kind: "incompatible",
      serverVersion: trimmedServer,
      clientVersion: trimmedClient,
      reason: "major_mismatch",
      message: `API major version mismatch: client requires v${trimmedClient}, but molf-api is v${trimmedServer}. Pull the latest repository and align molf-mcp / molf-runner with molf-api.`,
    };
  }

  if (parsedServer.minor < parsedClient.minor) {
    return {
      kind: "incompatible",
      serverVersion: trimmedServer,
      clientVersion: trimmedClient,
      reason: "server_too_old",
      message: `molf-api v${trimmedServer} is older than client requirement v${trimmedClient}. Deploy or restart a newer molf-api, or align molf-mcp / molf-runner to v${parsedServer.major}.${parsedServer.minor}.`,
    };
  }

  return {
    kind: "compatible",
    serverVersion: trimmedServer,
    clientVersion: trimmedClient,
  };
}
