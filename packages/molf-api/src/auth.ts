import {
  type ApiError,
  type Principal,
  parseUserId,
  type Viewer,
} from "@molf/engine";

export const TOKEN_PREFIX = "molf_tok_";
export const SESSION_PREFIX = "molf_ses_";
export const REQUIRED_TOKEN_SCOPE = "village:participate";
export const DEVICE_CODE_PREFIX = "MOLF";
export const DEVICE_CODE_TTL_SECONDS = 10 * 60;
const DEVICE_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const SESSION_COOKIE_NAME = "__Host-molf_session";
export const LOCAL_SESSION_COOKIE_NAME = "molf_session";
export const OAUTH_TX_COOKIE_NAME = "__Host-molf_oauth_tx";
export const LOCAL_OAUTH_TX_COOKIE_NAME = "molf_oauth_tx";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const OAUTH_TX_TTL_SECONDS = 10 * 60;

export function isHttpsRequest(request: Request, uiOrigin?: string): boolean {
  const forwardedProto = request.headers
    .get("X-Forwarded-Proto")
    ?.trim()
    .toLowerCase();
  if (forwardedProto === "https") {
    return true;
  }
  if (forwardedProto === "http") {
    return uiOrigin?.trim().startsWith("https://") ?? false;
  }
  if (uiOrigin !== undefined && uiOrigin.trim().length > 0) {
    return uiOrigin.trim().startsWith("https://");
  }
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return true;
  }
}

export function resolveSessionCookieName(useHostPrefix: boolean): string {
  return useHostPrefix ? SESSION_COOKIE_NAME : LOCAL_SESSION_COOKIE_NAME;
}

export function resolveOAuthTxCookieName(useHostPrefix: boolean): string {
  return useHostPrefix ? OAUTH_TX_COOKIE_NAME : LOCAL_OAUTH_TX_COOKIE_NAME;
}

export type ExtractedBearerToken =
  | { readonly kind: "none" }
  | { readonly kind: "token"; readonly token: string }
  | { readonly kind: "malformed" };

export type AuthResult =
  | {
      readonly kind: "anonymous";
      readonly viewer: Viewer;
      readonly staleSessionCookie?: boolean | undefined;
    }
  | {
      readonly kind: "authenticated";
      readonly principal: Principal;
      readonly viewer: Viewer;
      readonly sessionId?: string | undefined;
    }
  | {
      readonly kind: "unauthorized";
      readonly error: ApiError;
    };

export function generateRandomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

export function generateDeviceAuthCode(): {
  readonly code: string;
  readonly hint: string;
} {
  const alphabetLen = DEVICE_CODE_ALPHABET.length;
  const maxValidByte = 256 - (256 % alphabetLen);
  const chars: string[] = [];
  while (chars.length < 12) {
    const buf = new Uint8Array(24);
    crypto.getRandomValues(buf);
    for (const byte of buf) {
      if (byte < maxValidByte) {
        const ch = DEVICE_CODE_ALPHABET[byte % alphabetLen];
        if (ch !== undefined) {
          chars.push(ch);
          if (chars.length === 12) {
            break;
          }
        }
      }
    }
  }
  const seg1 = chars.slice(0, 4).join("");
  const seg2 = chars.slice(4, 8).join("");
  const seg3 = chars.slice(8, 12).join("");
  return {
    code: `${DEVICE_CODE_PREFIX}-${seg1}-${seg2}-${seg3}`,
    hint: `${DEVICE_CODE_PREFIX}-${seg1}-****-${seg3}`,
  };
}

export function normalizeDeviceAuthCode(raw: string): string | null {
  const upper = raw.trim().toUpperCase();
  if (
    !/^MOLF-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(upper)
  ) {
    return null;
  }
  return upper;
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export async function computePkceChallengeS256(
  verifier: string,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return encodeBase64Url(new Uint8Array(digest));
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ba = aBytes[i] ?? 0;
    const bb = bBytes[i] ?? 0;
    diff |= ba ^ bb;
  }
  return diff === 0;
}

export function parseCookies(header: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (header === null || header.trim().length === 0) {
    return map;
  }
  for (const part of header.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    if (key.length === 0) {
      continue;
    }
    try {
      map.set(key, decodeURIComponent(rawVal));
    } catch {
      map.set(key, rawVal);
    }
  }
  return map;
}

export function buildSessionCookieHeader(
  rawToken: string,
  useHostPrefix = true,
  maxAgeSeconds = SESSION_TTL_SECONDS,
): string {
  return `${resolveSessionCookieName(useHostPrefix)}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function buildClearSessionCookieHeader(useHostPrefix = true): string {
  return `${resolveSessionCookieName(useHostPrefix)}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function buildOAuthTxCookieHeader(
  value: string,
  useHostPrefix = true,
  maxAgeSeconds = OAUTH_TX_TTL_SECONDS,
): string {
  return `${resolveOAuthTxCookieName(useHostPrefix)}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function buildClearOAuthTxCookieHeader(useHostPrefix = true): string {
  return `${resolveOAuthTxCookieName(useHostPrefix)}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function isAllowedOrigin(
  origin: string,
  corsOriginEnv: string | undefined,
): boolean {
  if (corsOriginEnv === undefined || corsOriginEnv.trim().length === 0) {
    return true;
  }
  for (const allowed of corsOriginEnv.split(",")) {
    if (allowed.trim() === origin) {
      return true;
    }
  }
  return false;
}

export async function hashToken(rawToken: string): Promise<string> {
  const bytes = new TextEncoder().encode(rawToken);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (const byte of view) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

export function extractBearerToken(
  header: string | null,
): ExtractedBearerToken {
  if (header === null) {
    return { kind: "none" };
  }
  if (!header.startsWith("Bearer ")) {
    return { kind: "malformed" };
  }
  const token = header.slice("Bearer ".length).trim();
  if (token.length === 0 || /\s/.test(token)) {
    return { kind: "malformed" };
  }
  return { kind: "token", token };
}

function unauthorizedResult(message: string): AuthResult {
  return {
    kind: "unauthorized",
    error: {
      code: "UNAUTHORIZED",
      message,
      retryable: false,
    },
  };
}

interface ValidatedTokenRow {
  readonly id: string;
  readonly userId: string;
  readonly scope: string;
  readonly defaultPersonaId: string | null;
  readonly revokedAt: string | null;
  readonly lastUsedAt: string | null;
}

function parseTokenRow(
  row: Record<string, unknown> | null,
): ValidatedTokenRow | null {
  if (row === null) {
    return null;
  }
  const id = row.id;
  const userId = row.user_id;
  const scope = row.scope;
  const defaultPersonaId = row.default_persona_id ?? null;
  const revokedAt = row.revoked_at;
  const lastUsedAt = row.last_used_at ?? null;
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    typeof userId !== "string" ||
    typeof scope !== "string" ||
    (defaultPersonaId !== null && typeof defaultPersonaId !== "string") ||
    (revokedAt !== null && typeof revokedAt !== "string") ||
    (lastUsedAt !== null && typeof lastUsedAt !== "string")
  ) {
    return null;
  }
  return { id, userId, scope, defaultPersonaId, revokedAt, lastUsedAt };
}

const TOKEN_LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

function shouldUpdateTokenLastUsed(
  lastUsedAt: string | null,
  nowMs: number,
): boolean {
  if (lastUsedAt === null) {
    return true;
  }
  const parsedMs = Date.parse(lastUsedAt);
  if (!Number.isFinite(parsedMs)) {
    return true;
  }
  return nowMs - parsedMs >= TOKEN_LAST_USED_THROTTLE_MS;
}

async function recordTokenLastUsedBestEffort(
  db: D1Database,
  tokenId: string,
): Promise<void> {
  try {
    await db
      .prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), tokenId)
      .run();
  } catch {
    return;
  }
}

interface ValidatedSessionRow {
  readonly id: string;
  readonly userId: string;
  readonly expiresAt: string;
}

function parseSessionRow(
  row: Record<string, unknown> | null,
): ValidatedSessionRow | null {
  if (row === null) {
    return null;
  }
  const id = row.id;
  const userId = row.user_id;
  const expiresAt = row.expires_at;
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    typeof userId !== "string" ||
    userId.length === 0 ||
    typeof expiresAt !== "string"
  ) {
    return null;
  }
  return { id, userId, expiresAt };
}

export interface AuthenticateRequestOptions {
  readonly uiOrigin?: string | undefined;
  readonly waitUntil?: ((promise: Promise<unknown>) => void) | undefined;
}

export async function authenticateRequest(
  request: Request,
  db: D1Database,
  options?: AuthenticateRequestOptions,
): Promise<AuthResult> {
  const authHeader = request.headers.get("Authorization");
  if (authHeader !== null) {
    const extracted = extractBearerToken(authHeader);
    if (extracted.kind === "malformed") {
      return unauthorizedResult("Malformed Authorization header");
    }
    if (extracted.kind === "token") {
      if (!extracted.token.startsWith(TOKEN_PREFIX)) {
        return unauthorizedResult("Invalid API token format");
      }

      const tokenHash = await hashToken(extracted.token);
      const rawRow = await db
        .prepare(
          "SELECT id, user_id, scope, default_persona_id, revoked_at, last_used_at FROM api_tokens WHERE token_hash = ?",
        )
        .bind(tokenHash)
        .first();

      const row = parseTokenRow(rawRow);
      if (row === null) {
        return unauthorizedResult("Invalid API token");
      }
      if (row.revokedAt !== null) {
        return unauthorizedResult("API token has been revoked");
      }
      if (row.scope !== REQUIRED_TOKEN_SCOPE) {
        return unauthorizedResult("API token lacks required scope");
      }

      const userId = parseUserId(row.userId);
      if (userId === null) {
        return unauthorizedResult("Invalid user associated with API token");
      }

      if (shouldUpdateTokenLastUsed(row.lastUsedAt, Date.now())) {
        const updatePromise = recordTokenLastUsedBestEffort(db, row.id);
        if (options?.waitUntil !== undefined) {
          options.waitUntil(updatePromise);
        } else {
          await updatePromise;
        }
      }

      const principal: Principal = {
        userId,
        authMethod: "api_token",
        tokenId: row.id,
        defaultPersonaId: row.defaultPersonaId,
      };
      return {
        kind: "authenticated",
        principal,
        viewer: { kind: "user", userId },
      };
    }
  }

  const useHostPrefix = isHttpsRequest(request, options?.uiOrigin);
  const cookies = parseCookies(request.headers.get("Cookie"));
  const rawSession = useHostPrefix
    ? cookies.get(SESSION_COOKIE_NAME)
    : (cookies.get(LOCAL_SESSION_COOKIE_NAME) ??
      cookies.get(SESSION_COOKIE_NAME));
  if (rawSession !== undefined && rawSession.length > 0) {
    const sessionHash = await hashToken(rawSession);
    const rawSessionRow = await db
      .prepare(
        "SELECT id, user_id, expires_at FROM sessions WHERE token_hash = ?",
      )
      .bind(sessionHash)
      .first();
    const sessionRow = parseSessionRow(rawSessionRow);
    if (sessionRow !== null) {
      const expiresMs = Date.parse(sessionRow.expiresAt);
      const userId = parseUserId(sessionRow.userId);
      if (
        Number.isFinite(expiresMs) &&
        expiresMs > Date.now() &&
        userId !== null
      ) {
        const principal: Principal = {
          userId,
          authMethod: "discord_oauth",
        };
        return {
          kind: "authenticated",
          principal,
          viewer: { kind: "user", userId },
          sessionId: sessionRow.id,
        };
      }
    }
    return {
      kind: "anonymous",
      viewer: { kind: "unauthenticated" },
      staleSessionCookie: true,
    };
  }

  return {
    kind: "anonymous",
    viewer: { kind: "unauthenticated" },
  };
}
