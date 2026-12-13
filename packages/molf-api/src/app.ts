import {
  type ApiError,
  checkApiVersionCompatibility,
  type GameEventEnvelope,
  MOLF_API_VERSION,
  MOLF_API_VERSION_HEADER,
  MOLF_CLIENT_API_VERSION_HEADER,
  type PersonaId,
  parsePersonaId,
  parseUserId,
  parseVillageId,
  projectEventsForViewer,
  projectStateForViewer,
  type Viewer,
  type VillageCommand,
  type VillageId,
  type VillageStatus,
} from "@molf/engine";
import {
  type PersonaDocument,
  VANILLA_PERSONA,
  VANILLA_PERSONA_ID,
} from "@molf/persona";
import { type Context, Hono } from "hono";
import { cors } from "hono/cors";
import {
  authenticateRequest,
  buildClearOAuthTxCookieHeader,
  buildClearSessionCookieHeader,
  buildOAuthTxCookieHeader,
  buildSessionCookieHeader,
  computePkceChallengeS256,
  DEVICE_CODE_TTL_SECONDS,
  encodeBase64Url,
  generateDeviceAuthCode,
  generateRandomHex,
  hashToken,
  isAllowedOrigin,
  isHttpsRequest,
  normalizeDeviceAuthCode,
  OAUTH_TX_TTL_SECONDS,
  parseCookies,
  REQUIRED_TOKEN_SCOPE,
  resolveOAuthTxCookieName,
  SESSION_PREFIX,
  SESSION_TTL_SECONDS,
  TOKEN_PREFIX,
  timingSafeEqualString,
} from "./auth";
import type { Env } from "./env";
import {
  errorCodeToHttpStatus,
  parseAfterSeqQuery,
  parseArchiveSummary,
  parseCreateApiTokenBody,
  parseCreateDeviceCodeBody,
  parseCreateVillageBody,
  parseEventsJsonl,
  parseEventsLimitQuery,
  parseExchangeDeviceCodeBody,
  parseJoinVillageBody,
  parseJsonUnknown,
  parseLeaveBody,
  parseListLimitQuery,
  parseNightActionBody,
  parseSavePersonaBody,
  parseSetAvatarUrlBody,
  parseSpeechBody,
  parseStartBody,
  parseStoredPersonaDocument,
  parseUpdateVillageSettingsBody,
  parseVillageStatusListQuery,
  parseVoteBody,
  reconstructStateFromArchive,
} from "./validation";

const MAX_PERSONAS_PER_USER = 20;
const MAX_PENDING_DEVICE_CODES_PER_USER = 10;

interface VillageIndexRow {
  readonly id: string;
  readonly title: string;
  readonly status: VillageStatus;
  readonly playerCount: number;
  readonly maxPlayers: number;
  readonly createdBy: string;
  readonly r2Prefix: string | null;
  readonly createdAt: string;
  readonly archivedAt: string | null;
  // participant=me 一覧でのみ付く、自分の参加情報
  readonly playerId?: string | undefined;
  readonly playerDisplayName?: string | undefined;
  readonly personaId?: string | null | undefined;
  readonly participantKind?: string | null | undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseVillageStatusValue(value: unknown): VillageStatus | null {
  switch (value) {
    case "recruiting":
    case "playing":
    case "epilogue":
    case "archived":
    case "abandoned":
      return value;
    default:
      return null;
  }
}

function parseVillageIndexRow(
  row: Record<string, unknown> | null,
): VillageIndexRow | null {
  if (row === null) {
    return null;
  }
  const id = row.id;
  const title = row.title;
  const status = parseVillageStatusValue(row.status);
  const playerCount = row.player_count;
  const maxPlayers = row.max_players;
  const createdBy = row.created_by;
  const r2Prefix = row.r2_prefix;
  const createdAt = row.created_at;
  const archivedAt = row.archived_at;

  if (
    typeof id !== "string" ||
    typeof title !== "string" ||
    status === null ||
    typeof playerCount !== "number" ||
    typeof maxPlayers !== "number" ||
    typeof createdBy !== "string" ||
    (r2Prefix !== null && typeof r2Prefix !== "string") ||
    typeof createdAt !== "string" ||
    (archivedAt !== null && typeof archivedAt !== "string")
  ) {
    return null;
  }

  const joined: VillageIndexRow = {
    id,
    title,
    status,
    playerCount,
    maxPlayers,
    createdBy,
    r2Prefix,
    createdAt,
    archivedAt,
  };
  if (typeof row.player_id === "string") {
    return {
      ...joined,
      playerId: row.player_id,
      playerDisplayName:
        typeof row.display_name === "string" ? row.display_name : undefined,
      personaId: typeof row.persona_id === "string" ? row.persona_id : null,
      participantKind:
        typeof row.participant_kind === "string" ? row.participant_kind : null,
    };
  }
  return joined;
}

async function findVillageIndexRow(
  db: D1Database,
  villageId: VillageId,
): Promise<VillageIndexRow | null> {
  const row = await db
    .prepare(
      "SELECT id, title, status, player_count, max_players, created_by, r2_prefix, created_at, archived_at FROM villages_index WHERE id = ?",
    )
    .bind(villageId)
    .first();
  return parseVillageIndexRow(row);
}

function isStoredInR2(indexRow: VillageIndexRow): boolean {
  return indexRow.r2Prefix !== null || indexRow.status === "archived";
}

function errorJson(_c: Context<{ Bindings: Env }>, error: ApiError): Response {
  return new Response(JSON.stringify(error), {
    status: errorCodeToHttpStatus(error.code),
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function unauthorizedJson(
  c: Context<{ Bindings: Env }>,
  error: ApiError,
  clearSessionCookie = false,
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
  });
  if (clearSessionCookie) {
    const useHostPrefix = isHttpsRequest(c.req.raw, c.env.UI_ORIGIN);
    headers.append("Set-Cookie", buildClearSessionCookieHeader(useHostPrefix));
  }
  return new Response(JSON.stringify(error), {
    status: 401,
    headers,
  });
}

type AuthenticatedAuthResult = Extract<
  Awaited<ReturnType<typeof authenticateRequest>>,
  { readonly kind: "authenticated" }
>;

async function requireAuthenticatedPrincipal(
  c: Context<{ Bindings: Env }>,
): Promise<
  | {
      readonly ok: true;
      readonly principal: AuthenticatedAuthResult["principal"];
      readonly viewer: Viewer;
      readonly sessionId?: string | undefined;
    }
  | { readonly ok: false; readonly response: Response }
> {
  const auth = await authenticateRequest(c.req.raw, c.env.DB, {
    uiOrigin: c.env.UI_ORIGIN,
  });
  if (auth.kind !== "authenticated") {
    const clearCookie =
      auth.kind === "anonymous" && auth.staleSessionCookie === true;
    return {
      ok: false,
      response: unauthorizedJson(
        c,
        auth.kind === "unauthorized"
          ? auth.error
          : {
              code: "UNAUTHORIZED",
              message: "Authentication required",
              retryable: false,
            },
        clearCookie,
      ),
    };
  }
  return {
    ok: true,
    principal: auth.principal,
    viewer: auth.viewer,
    sessionId: auth.sessionId,
  };
}

function parsePersonaIdParam(
  c: Context<{ Bindings: Env }>,
):
  | { readonly ok: true; readonly personaId: PersonaId }
  | { readonly ok: false; readonly response: Response } {
  const raw = c.req.param("personaId");
  const personaId = typeof raw === "string" ? parsePersonaId(raw) : null;
  if (personaId === null) {
    return {
      ok: false,
      response: errorJson(c, {
        code: "VALIDATION_ERROR",
        message: "Invalid personaId",
        retryable: false,
      }),
    };
  }
  return { ok: true, personaId };
}

async function findTokenDefaultPersonaId(
  db: D1Database,
  tokenId: string | undefined,
): Promise<PersonaId | null> {
  if (tokenId === undefined) {
    return null;
  }
  const row = await db
    .prepare("SELECT default_persona_id FROM api_tokens WHERE id = ?")
    .bind(tokenId)
    .first();
  if (row === null || typeof row.default_persona_id !== "string") {
    return null;
  }
  return parsePersonaId(row.default_persona_id);
}

function randomUint32(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] ?? 1;
}

function generateVillageId(): VillageId {
  const raw = `v_${crypto.randomUUID()}`;
  const parsed = parseVillageId(raw);
  if (parsed === null) {
    throw new Error("Failed to generate valid VillageId");
  }
  return parsed;
}

function getVillageStub(env: Env, villageId: VillageId): DurableObjectStub {
  const id = env.VILLAGE_DO.idFromName(villageId);
  return env.VILLAGE_DO.get(id);
}

async function readJsonBody(
  request: Request,
): Promise<
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: ApiError }
> {
  try {
    const text = await request.text();
    if (text.trim().length === 0) {
      return {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Request body is required",
          retryable: false,
        },
      };
    }
    return { ok: true, value: parseJsonUnknown(text) };
  } catch {
    return {
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid JSON body",
        retryable: false,
      },
    };
  }
}

async function loadArchiveFromR2(
  bucket: R2Bucket | undefined,
  villageId: VillageId,
  r2Prefix: string | null,
): Promise<
  | {
      readonly ok: true;
      readonly summary: ReturnType<typeof parseArchiveSummary> & {};
      readonly events: readonly GameEventEnvelope[];
    }
  | { readonly ok: false; readonly error: ApiError }
> {
  if (bucket === undefined) {
    return {
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "Archive storage (R2) is not configured",
        retryable: false,
      },
    };
  }
  const prefix = r2Prefix ?? `archives/${villageId}`;
  const [summaryObj, eventsObj] = await Promise.all([
    bucket.get(`${prefix}/summary.json`),
    bucket.get(`${prefix}/events.jsonl`),
  ]);
  if (summaryObj === null || eventsObj === null) {
    return {
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "Archive files not found",
        retryable: false,
      },
    };
  }

  try {
    const [summaryText, eventsText] = await Promise.all([
      summaryObj.text(),
      eventsObj.text(),
    ]);
    const summary = parseArchiveSummary(parseJsonUnknown(summaryText));
    const events = parseEventsJsonl(eventsText);
    if (summary === null || events === null) {
      return {
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: "Corrupted archive data",
          retryable: false,
        },
      };
    }
    return { ok: true, summary, events };
  } catch {
    return {
      ok: false,
      error: {
        code: "NOT_FOUND",
        message: "Failed to read archive data",
        retryable: false,
      },
    };
  }
}

async function forwardDoJsonResponse(doRes: Response): Promise<Response> {
  const bodyText = await doRes.text();
  return new Response(bodyText, {
    status: doRes.status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

async function loadUserAvatarsForState(
  db: D1Database,
  stateObj: unknown,
): Promise<Record<string, string>> {
  if (!isPlainObject(stateObj) || !Array.isArray(stateObj.players)) {
    return {};
  }
  // playerId -> userId の対応を取り、戻り値は playerId キーで返す。
  // 投影で userId が伏せられている対戦中でも、DO が解決した場合は
  // そちらを優先するため、ここは開示済みの場合のフォールバック。
  const pairs: { playerId: string; userId: string }[] = [];
  const seen = new Set<string>();
  for (const player of stateObj.players) {
    if (
      isPlainObject(player) &&
      typeof player.playerId === "string" &&
      player.playerId.length > 0 &&
      typeof player.userId === "string" &&
      player.userId.length > 0 &&
      !seen.has(player.userId)
    ) {
      seen.add(player.userId);
      pairs.push({ playerId: player.playerId, userId: player.userId });
    }
  }
  if (pairs.length === 0) {
    return {};
  }

  const userIds = pairs.map((p) => p.userId);
  const placeholders = userIds.map(() => "?").join(", ");
  const dbRes = await db
    .prepare(`SELECT id, avatar_url FROM users WHERE id IN (${placeholders})`)
    .bind(...userIds)
    .all();

  const byUserId: Record<string, string> = {};
  for (const row of dbRes.results) {
    if (
      typeof row.id === "string" &&
      typeof row.avatar_url === "string" &&
      row.avatar_url.length > 0
    ) {
      byUserId[row.id] = row.avatar_url;
    }
  }
  const avatars: Record<string, string> = {};
  for (const pair of pairs) {
    const url = byUserId[pair.userId];
    if (url !== undefined) {
      avatars[pair.playerId] = url;
    }
  }
  return avatars;
}

function pickStringRecord(value: unknown): Record<string, string> | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" && entry.length > 0) {
      out[key] = entry;
    }
  }
  return out;
}

async function setUserAvatarUrl(
  db: D1Database,
  userId: string,
  avatarUrl: string | null,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO users (id, discord_user_id, display_name, avatar_url, role, created_at)
       VALUES (?, NULL, ?, ?, 'player', ?)
       ON CONFLICT(id) DO UPDATE SET avatar_url = excluded.avatar_url`,
    )
    .bind(userId, userId, avatarUrl, new Date().toISOString())
    .run();
}

async function loadPersonaNamesForState(
  db: D1Database,
  stateObj: unknown,
): Promise<Record<string, string>> {
  if (!isPlainObject(stateObj) || !Array.isArray(stateObj.players)) {
    return {};
  }
  const personaIds: string[] = [];
  for (const entry of stateObj.players) {
    if (!isPlainObject(entry)) {
      continue;
    }
    const personaId = entry.personaId;
    if (
      typeof personaId === "string" &&
      personaId.length > 0 &&
      !personaIds.includes(personaId)
    ) {
      personaIds.push(personaId);
    }
  }
  if (personaIds.length === 0) {
    return {};
  }
  const placeholders = personaIds.map(() => "?").join(", ");
  const rows = await db
    .prepare(`SELECT id, name FROM personas WHERE id IN (${placeholders})`)
    .bind(...personaIds)
    .all<{ id: string; name: string }>();
  const result: Record<string, string> = {};
  for (const row of rows.results ?? []) {
    if (typeof row.id === "string" && typeof row.name === "string") {
      result[row.id] = row.name;
    }
  }
  return result;
}

async function forwardDoSnapshotWithAvatars(
  db: D1Database,
  doRes: Response,
  includeAvatars = true,
): Promise<Response> {
  if (!doRes.ok || !includeAvatars) {
    return forwardDoJsonResponse(doRes);
  }
  const bodyText = await doRes.text();
  const parsed = parseJsonUnknown(bodyText);
  if (!isPlainObject(parsed)) {
    return new Response(bodyText, {
      status: doRes.status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const userAvatars =
    pickStringRecord(parsed.userAvatars) ??
    (await loadUserAvatarsForState(db, parsed.trustedSystemState));
  const stateObj = isPlainObject(parsed.trustedSystemState)
    ? parsed.trustedSystemState
    : null;
  const shouldLoadPersonaNames =
    stateObj !== null &&
    (stateObj.status === "epilogue" || stateObj.status === "archived");
  const personaNames = shouldLoadPersonaNames
    ? await loadPersonaNamesForState(db, stateObj)
    : {};
  return new Response(
    JSON.stringify({ ...parsed, userAvatars, personaNames }),
    {
      status: doRes.status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    },
  );
}

interface ParsedCommandResponse {
  readonly deduplicated: boolean;
  readonly status: VillageStatus;
  readonly phase: string;
  readonly dayNumber: number;
  readonly phaseEndsAt: string | null;
  readonly playerCount: number;
  readonly emittedEvents: readonly Record<string, unknown>[];
  readonly trustedSystemState: Record<string, unknown>;
}

function parseCommandResponsePayload(
  raw: unknown,
): ParsedCommandResponse | null {
  if (
    !isPlainObject(raw) ||
    typeof raw.deduplicated !== "boolean" ||
    typeof raw.phase !== "string" ||
    typeof raw.dayNumber !== "number" ||
    typeof raw.playerCount !== "number" ||
    !Array.isArray(raw.emittedEvents) ||
    !isPlainObject(raw.trustedSystemState)
  ) {
    return null;
  }
  const status = parseVillageStatusValue(raw.status);
  if (
    status === null ||
    (raw.phaseEndsAt !== null && typeof raw.phaseEndsAt !== "string")
  ) {
    return null;
  }
  const emittedEvents: Record<string, unknown>[] = [];
  for (const item of raw.emittedEvents) {
    if (!isPlainObject(item)) {
      return null;
    }
    emittedEvents.push(item);
  }
  return {
    deduplicated: raw.deduplicated,
    status,
    phase: raw.phase,
    dayNumber: raw.dayNumber,
    phaseEndsAt: raw.phaseEndsAt,
    playerCount: raw.playerCount,
    emittedEvents,
    trustedSystemState: raw.trustedSystemState,
  };
}

function findEmittedEventByKind(
  emittedEvents: readonly Record<string, unknown>[],
  kind: string,
): Record<string, unknown> | null {
  for (const event of emittedEvents) {
    if (isPlainObject(event.payload) && event.payload.kind === kind) {
      return event;
    }
  }
  return null;
}

interface OAuthTxPayload {
  readonly state: string;
  readonly codeVerifier: string;
  readonly returnTo: string;
  readonly expMs: number;
}

function resolveSafeReturnTo(raw: string | undefined): string {
  if (
    raw === undefined ||
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    raw.includes("\\")
  ) {
    return "/";
  }
  return raw;
}

function resolveUiBaseOrigin(c: Context<{ Bindings: Env }>): URL {
  const envUiOrigin = c.env.UI_ORIGIN?.trim();
  if (envUiOrigin !== undefined && envUiOrigin.length > 0) {
    return new URL(envUiOrigin);
  }
  const forwardedHost = c.req.header("X-Forwarded-Host")?.trim();
  const forwardedProto = c.req.header("X-Forwarded-Proto")?.trim() || "https";
  if (forwardedHost !== undefined && forwardedHost.length > 0) {
    return new URL(`${forwardedProto}://${forwardedHost}`);
  }
  return new URL(c.req.url);
}

function resolveDiscordRedirectUri(c: Context<{ Bindings: Env }>): string {
  const configured = c.env.DISCORD_REDIRECT_URI?.trim();
  if (configured !== undefined && configured.length > 0) {
    return configured;
  }
  const base = resolveUiBaseOrigin(c);
  const path =
    c.env.UI_ORIGIN !== undefined && c.env.UI_ORIGIN.trim().length > 0
      ? "/api/auth/discord/callback"
      : "/auth/discord/callback";
  return new URL(path, base).toString();
}

function buildAuthErrorRedirect(
  c: Context<{ Bindings: Env }>,
  errorCode: string,
  clearTxCookie = false,
): Response {
  const base = resolveUiBaseOrigin(c);
  const dest = new URL("/", base);
  dest.searchParams.set("auth_error", errorCode);
  const headers = new Headers({
    Location: dest.toString(),
    "Cache-Control": "no-store",
  });
  if (clearTxCookie) {
    const useHostPrefix = isHttpsRequest(c.req.raw, c.env.UI_ORIGIN);
    headers.append("Set-Cookie", buildClearOAuthTxCookieHeader(useHostPrefix));
  }
  return new Response(null, { status: 302, headers });
}

function parseOAuthTxCookie(raw: string | undefined): OAuthTxPayload | null {
  if (raw === undefined || raw.length === 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isPlainObject(parsed)) {
      return null;
    }
    if (
      typeof parsed.state !== "string" ||
      typeof parsed.codeVerifier !== "string" ||
      typeof parsed.returnTo !== "string" ||
      typeof parsed.expMs !== "number"
    ) {
      return null;
    }
    return {
      state: parsed.state,
      codeVerifier: parsed.codeVerifier,
      returnTo: resolveSafeReturnTo(parsed.returnTo),
      expMs: parsed.expMs,
    };
  } catch {
    return null;
  }
}

function resolveServerApiVersion(env: Env): string {
  const override = env.API_VERSION_OVERRIDE?.trim();
  return override !== undefined && override.length > 0
    ? override
    : MOLF_API_VERSION;
}

type DeviceAuthCodeStatus = "pending" | "consumed" | "expired" | "revoked";

function resolveDeviceAuthCodeStatus(
  row: {
    readonly expiresAt: string;
    readonly consumedAt: string | null;
    readonly revokedAt: string | null;
  },
  nowMs: number,
): DeviceAuthCodeStatus {
  if (row.revokedAt !== null) {
    return "revoked";
  }
  if (row.consumedAt !== null) {
    return "consumed";
  }
  const expiresMs = Date.parse(row.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return "expired";
  }
  return "pending";
}

const app = new Hono<{ Bindings: Env }>();

app.use("*", async (c, next) => {
  await next();
  if (c.res.status !== 101) {
    c.res.headers.set(MOLF_API_VERSION_HEADER, resolveServerApiVersion(c.env));
    c.res.headers.set("X-Content-Type-Options", "nosniff");
    c.res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    c.res.headers.set("X-Frame-Options", "DENY");
  }
});

app.use(
  "*",
  cors({
    origin: (origin, c) => {
      const envObj: unknown = c.env;
      const allowedOrigin =
        isPlainObject(envObj) && typeof envObj.CORS_ORIGIN === "string"
          ? envObj.CORS_ORIGIN
          : undefined;
      if (allowedOrigin === undefined || allowedOrigin.trim().length === 0) {
        return origin;
      }
      return isAllowedOrigin(origin, allowedOrigin) ? origin : null;
    },
    credentials: true,
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Authorization",
      MOLF_CLIENT_API_VERSION_HEADER,
    ],
    exposeHeaders: [MOLF_API_VERSION_HEADER],
  }),
);

app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  const clientApiVersion = c.req.header(MOLF_CLIENT_API_VERSION_HEADER);
  if (clientApiVersion !== undefined && url.pathname !== "/health") {
    const serverApiVersion = resolveServerApiVersion(c.env);
    const check = checkApiVersionCompatibility(
      clientApiVersion,
      serverApiVersion,
    );
    if (check.kind === "incompatible") {
      return errorJson(c, {
        code: "API_VERSION_MISMATCH",
        message: check.message,
        retryable: false,
        details: {
          serverApiVersion: check.serverVersion,
          clientApiVersion: check.clientVersion,
          reason: check.reason,
        },
      });
    }
  }
  await next();
});

app.get("/health", (c) => {
  return c.json({
    ok: true,
    service: "molf-api",
    apiVersion: resolveServerApiVersion(c.env),
  });
});

app.get("/auth/discord", async (c) => {
  const clientId = c.env.DISCORD_CLIENT_ID?.trim();
  const clientSecret = c.env.DISCORD_CLIENT_SECRET?.trim();
  if (
    clientId === undefined ||
    clientId.length === 0 ||
    clientSecret === undefined ||
    clientSecret.length === 0
  ) {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message: "Discord OAuth is not configured on this server",
      retryable: false,
    });
  }

  const state = generateRandomHex(24);
  const verifierBytes = new Uint8Array(48);
  crypto.getRandomValues(verifierBytes);
  const codeVerifier = encodeBase64Url(verifierBytes);
  const codeChallenge = await computePkceChallengeS256(codeVerifier);
  const returnTo = resolveSafeReturnTo(c.req.query("returnTo"));
  const redirectUri = resolveDiscordRedirectUri(c);

  const txPayload: OAuthTxPayload = {
    state,
    codeVerifier,
    returnTo,
    expMs: Date.now() + OAUTH_TX_TTL_SECONDS * 1000,
  };

  const authorizeBase =
    c.env.DISCORD_AUTHORIZE_URL?.trim() ||
    "https://discord.com/oauth2/authorize";
  const authUrl = new URL(authorizeBase);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("scope", "identify");
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  const useHostPrefix = isHttpsRequest(c.req.raw, c.env.UI_ORIGIN);
  const headers = new Headers({
    Location: authUrl.toString(),
    "Cache-Control": "no-store",
  });
  headers.append(
    "Set-Cookie",
    buildOAuthTxCookieHeader(JSON.stringify(txPayload), useHostPrefix),
  );
  return new Response(null, { status: 302, headers });
});

app.get("/auth/discord/callback", async (c) => {
  const useHostPrefix = isHttpsRequest(c.req.raw, c.env.UI_ORIGIN);
  const clientId = c.env.DISCORD_CLIENT_ID?.trim();
  const clientSecret = c.env.DISCORD_CLIENT_SECRET?.trim();
  if (
    clientId === undefined ||
    clientId.length === 0 ||
    clientSecret === undefined ||
    clientSecret.length === 0
  ) {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message: "Discord OAuth is not configured on this server",
      retryable: false,
    });
  }

  const oauthError = c.req.query("error");
  if (oauthError !== undefined && oauthError.length > 0) {
    return buildAuthErrorRedirect(c, "oauth_denied", true);
  }

  const code = c.req.query("code");
  const stateParam = c.req.query("state");
  const cookies = parseCookies(c.req.header("Cookie") ?? null);
  const tx = parseOAuthTxCookie(
    cookies.get(resolveOAuthTxCookieName(useHostPrefix)),
  );

  if (
    code === undefined ||
    code.length === 0 ||
    stateParam === undefined ||
    stateParam.length === 0 ||
    tx === null ||
    tx.expMs < Date.now() ||
    !timingSafeEqualString(stateParam, tx.state)
  ) {
    return buildAuthErrorRedirect(c, "oauth_state_invalid", true);
  }

  const discordApiBase =
    c.env.DISCORD_API_BASE_URL?.trim().replace(/\/+$/g, "") ||
    "https://discord.com/api/v10";
  const redirectUri = resolveDiscordRedirectUri(c);

  let tokenJson: unknown;
  try {
    const tokenRes = await fetch(`${discordApiBase}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: tx.codeVerifier,
      }).toString(),
    });
    if (!tokenRes.ok) {
      return buildAuthErrorRedirect(c, "oauth_token_exchange_failed", true);
    }
    tokenJson = await tokenRes.json();
  } catch {
    return buildAuthErrorRedirect(c, "oauth_token_exchange_failed", true);
  }

  const accessToken =
    isPlainObject(tokenJson) && typeof tokenJson.access_token === "string"
      ? tokenJson.access_token
      : null;
  if (accessToken === null || accessToken.length === 0) {
    return buildAuthErrorRedirect(c, "oauth_token_exchange_failed", true);
  }

  let discordProfile: unknown;
  try {
    const meRes = await fetch(`${discordApiBase}/users/@me`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!meRes.ok) {
      return buildAuthErrorRedirect(c, "oauth_profile_failed", true);
    }
    discordProfile = await meRes.json();
  } catch {
    return buildAuthErrorRedirect(c, "oauth_profile_failed", true);
  }

  if (
    !isPlainObject(discordProfile) ||
    typeof discordProfile.id !== "string" ||
    !/^\d{1,32}$/.test(discordProfile.id)
  ) {
    return buildAuthErrorRedirect(c, "oauth_profile_failed", true);
  }

  const discordId = discordProfile.id;

  const userId = parseUserId(`u_discord_${discordId}`);
  if (userId === null) {
    return buildAuthErrorRedirect(c, "oauth_profile_failed", true);
  }

  const rawDisplayName =
    typeof discordProfile.global_name === "string" &&
    discordProfile.global_name.trim().length > 0
      ? discordProfile.global_name.trim()
      : typeof discordProfile.username === "string" &&
          discordProfile.username.trim().length > 0
        ? discordProfile.username.trim()
        : `Discord-${discordId.slice(-4)}`;
  const displayName = rawDisplayName.slice(0, 64);
  const avatarUrl =
    typeof discordProfile.avatar === "string" &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(discordProfile.avatar)
      ? `https://cdn.discordapp.com/avatars/${discordId}/${discordProfile.avatar}.png`
      : null;

  const nowIso = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO users (id, discord_user_id, display_name, avatar_url, role, created_at)
     VALUES (?, ?, ?, ?, 'player', ?)
     ON CONFLICT(discord_user_id) DO UPDATE SET
       display_name = excluded.display_name`,
  )
    .bind(userId, discordId, displayName, avatarUrl, nowIso)
    .run();

  const rawSessionToken = `${SESSION_PREFIX}${generateRandomHex(32)}`;
  const sessionHash = await hashToken(rawSessionToken);
  const sessionId = `ses_${crypto.randomUUID()}`;
  const expiresAt = new Date(
    Date.now() + SESSION_TTL_SECONDS * 1000,
  ).toISOString();

  await c.env.DB.prepare(
    "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(sessionId, userId, sessionHash, expiresAt, nowIso)
    .run();

  const dest = new URL(tx.returnTo, resolveUiBaseOrigin(c));
  const headers = new Headers({
    Location: dest.toString(),
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", buildClearOAuthTxCookieHeader(useHostPrefix));
  headers.append(
    "Set-Cookie",
    buildSessionCookieHeader(rawSessionToken, useHostPrefix),
  );
  return new Response(null, { status: 302, headers });
});

app.post("/auth/logout", async (c) => {
  const useHostPrefix = isHttpsRequest(c.req.raw, c.env.UI_ORIGIN);
  const auth = await authenticateRequest(c.req.raw, c.env.DB, {
    uiOrigin: c.env.UI_ORIGIN,
  });
  if (auth.kind === "authenticated" && auth.sessionId !== undefined) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE id = ?")
      .bind(auth.sessionId)
      .run();
  }
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Clear-Site-Data": '"cookies", "storage", "cache"',
  });
  headers.append("Set-Cookie", buildClearSessionCookieHeader(useHostPrefix));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
});

app.get("/me", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }
  const row = await c.env.DB.prepare(
    "SELECT id, discord_user_id, display_name, avatar_url, role, created_at FROM users WHERE id = ?",
  )
    .bind(auth.principal.userId)
    .first();

  return c.json({
    user: {
      userId: auth.principal.userId,
      discordUserId:
        row !== null && typeof row.discord_user_id === "string"
          ? row.discord_user_id
          : null,
      displayName:
        row !== null && typeof row.display_name === "string"
          ? row.display_name
          : auth.principal.userId,
      avatarUrl:
        row !== null && typeof row.avatar_url === "string"
          ? row.avatar_url
          : null,
      role: row !== null && typeof row.role === "string" ? row.role : "player",
      authMethod: auth.principal.authMethod,
    },
  });
});

app.post("/me/avatar-url", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }
  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return errorJson(c, rawBodyResult.error);
  }
  const parsed = parseSetAvatarUrlBody(rawBodyResult.value);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }
  await setUserAvatarUrl(
    c.env.DB,
    auth.principal.userId,
    parsed.value.avatarUrl,
  );
  return c.json({
    ok: true,
    userId: auth.principal.userId,
    avatarUrl: parsed.value.avatarUrl,
  });
});

app.get("/tokens", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }
  const dbResult = await c.env.DB.prepare(
    "SELECT id, token_prefix, name, scope, default_persona_id, last_used_at, revoked_at, created_at FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC",
  )
    .bind(auth.principal.userId)
    .all();

  const tokens = dbResult.results.map((row) => ({
    id: String(row.id ?? ""),
    tokenPrefix: String(row.token_prefix ?? ""),
    name: String(row.name ?? ""),
    scope: String(row.scope ?? REQUIRED_TOKEN_SCOPE),
    defaultPersonaId:
      typeof row.default_persona_id === "string"
        ? row.default_persona_id
        : null,
    lastUsedAt: typeof row.last_used_at === "string" ? row.last_used_at : null,
    revokedAt: typeof row.revoked_at === "string" ? row.revoked_at : null,
    createdAt: String(row.created_at ?? ""),
  }));

  return c.json({ tokens });
});

app.post("/tokens", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }
  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return errorJson(c, rawBodyResult.error);
  }
  const parsedBody = parseCreateApiTokenBody(rawBodyResult.value);
  if (!parsedBody.ok) {
    return errorJson(c, parsedBody.error);
  }

  const rawToken = `${TOKEN_PREFIX}${generateRandomHex(24)}`;
  const tokenHash = await hashToken(rawToken);
  const tokenPrefix = rawToken.slice(0, 16);
  const tokenId = `tok_${crypto.randomUUID()}`;
  const createdAt = new Date().toISOString();

  await c.env.DB.prepare(
    "INSERT INTO api_tokens (id, user_id, token_hash, token_prefix, name, scope, default_persona_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      tokenId,
      auth.principal.userId,
      tokenHash,
      tokenPrefix,
      parsedBody.value.name,
      REQUIRED_TOKEN_SCOPE,
      parsedBody.value.defaultPersonaId ?? null,
      createdAt,
    )
    .run();

  return c.json(
    {
      token: rawToken,
      metadata: {
        id: tokenId,
        tokenPrefix,
        name: parsedBody.value.name,
        scope: REQUIRED_TOKEN_SCOPE,
        defaultPersonaId: parsedBody.value.defaultPersonaId ?? null,
        lastUsedAt: null,
        revokedAt: null,
        createdAt,
      },
    },
    201,
  );
});

app.delete("/tokens/:tokenId", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }
  const tokenId = c.req.param("tokenId");
  if (typeof tokenId !== "string" || tokenId.trim().length === 0) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Invalid tokenId",
      retryable: false,
    });
  }

  const existing = await c.env.DB.prepare(
    "SELECT id, revoked_at FROM api_tokens WHERE id = ? AND user_id = ?",
  )
    .bind(tokenId, auth.principal.userId)
    .first();
  if (existing === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "API token not found",
      retryable: false,
    });
  }

  const revokedAt =
    typeof existing.revoked_at === "string"
      ? existing.revoked_at
      : new Date().toISOString();

  if (existing.revoked_at === null) {
    await c.env.DB.prepare(
      "UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL",
    )
      .bind(revokedAt, tokenId, auth.principal.userId)
      .run();
  }

  return c.json({
    ok: true,
    tokenId,
    revokedAt,
  });
});

app.get("/auth/device-codes", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }
  if (auth.principal.authMethod !== "discord_oauth") {
    return errorJson(c, {
      code: "FORBIDDEN_ROLE",
      message:
        "Device authorization codes can only be managed by a browser session",
      retryable: false,
    });
  }

  const dbResult = await c.env.DB.prepare(
    "SELECT id, code_hint, token_name, default_persona_id, expires_at, consumed_at, revoked_at, issued_token_id, created_at FROM device_auth_codes WHERE user_id = ? ORDER BY created_at DESC LIMIT 50",
  )
    .bind(auth.principal.userId)
    .all();

  const nowMs = Date.now();
  const codes = dbResult.results.map((row) => {
    const expiresAt = String(row.expires_at ?? "");
    const consumedAt =
      typeof row.consumed_at === "string" ? row.consumed_at : null;
    const revokedAt =
      typeof row.revoked_at === "string" ? row.revoked_at : null;
    return {
      id: String(row.id ?? ""),
      codeHint: String(row.code_hint ?? ""),
      tokenName: String(row.token_name ?? ""),
      defaultPersonaId:
        typeof row.default_persona_id === "string"
          ? row.default_persona_id
          : null,
      expiresAt,
      consumedAt,
      revokedAt,
      issuedTokenId:
        typeof row.issued_token_id === "string" ? row.issued_token_id : null,
      createdAt: String(row.created_at ?? ""),
      status: resolveDeviceAuthCodeStatus(
        { expiresAt, consumedAt, revokedAt },
        nowMs,
      ),
    };
  });

  return c.json({ codes });
});

app.post("/auth/device-codes", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }
  if (auth.principal.authMethod !== "discord_oauth") {
    return errorJson(c, {
      code: "FORBIDDEN_ROLE",
      message:
        "Device authorization codes can only be issued from a browser session",
      retryable: false,
    });
  }

  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return errorJson(c, rawBodyResult.error);
  }
  const parsedBody = parseCreateDeviceCodeBody(rawBodyResult.value);
  if (!parsedBody.ok) {
    return errorJson(c, parsedBody.error);
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const countRow = await c.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM device_auth_codes WHERE user_id = ? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?",
  )
    .bind(auth.principal.userId, nowIso)
    .first();
  const pendingCount =
    countRow !== null && typeof countRow.count === "number"
      ? countRow.count
      : 0;
  if (pendingCount >= MAX_PENDING_DEVICE_CODES_PER_USER) {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message: `Too many active device authorization codes (limit ${MAX_PENDING_DEVICE_CODES_PER_USER}). Revoke unused codes or wait for them to expire.`,
      retryable: false,
    });
  }

  const { code, hint } = generateDeviceAuthCode();
  const codeHash = await hashToken(code);
  const codeId = `dac_${crypto.randomUUID()}`;
  const expiresAt = new Date(
    nowMs + DEVICE_CODE_TTL_SECONDS * 1000,
  ).toISOString();

  await c.env.DB.prepare(
    "INSERT INTO device_auth_codes (id, user_id, code_hash, code_hint, token_name, default_persona_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      codeId,
      auth.principal.userId,
      codeHash,
      hint,
      parsedBody.value.tokenName,
      parsedBody.value.defaultPersonaId ?? null,
      expiresAt,
      nowIso,
    )
    .run();

  return c.json(
    {
      code,
      expiresInSeconds: DEVICE_CODE_TTL_SECONDS,
      metadata: {
        id: codeId,
        codeHint: hint,
        tokenName: parsedBody.value.tokenName,
        defaultPersonaId: parsedBody.value.defaultPersonaId ?? null,
        expiresAt,
        consumedAt: null,
        revokedAt: null,
        issuedTokenId: null,
        createdAt: nowIso,
        status: "pending" as const,
      },
    },
    201,
  );
});

app.delete("/auth/device-codes/:codeId", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }
  if (auth.principal.authMethod !== "discord_oauth") {
    return errorJson(c, {
      code: "FORBIDDEN_ROLE",
      message:
        "Device authorization codes can only be revoked from a browser session",
      retryable: false,
    });
  }

  const codeId = c.req.param("codeId");
  if (typeof codeId !== "string" || codeId.trim().length === 0) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Invalid codeId",
      retryable: false,
    });
  }

  const existing = await c.env.DB.prepare(
    "SELECT id, consumed_at, revoked_at FROM device_auth_codes WHERE id = ? AND user_id = ?",
  )
    .bind(codeId, auth.principal.userId)
    .first();
  if (existing === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Device authorization code not found",
      retryable: false,
    });
  }

  if (existing.consumed_at !== null) {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message: "Device authorization code has already been exchanged",
      retryable: false,
    });
  }

  const revokedAt =
    typeof existing.revoked_at === "string"
      ? existing.revoked_at
      : new Date().toISOString();

  if (existing.revoked_at === null) {
    await c.env.DB.prepare(
      "UPDATE device_auth_codes SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL AND consumed_at IS NULL",
    )
      .bind(revokedAt, codeId, auth.principal.userId)
      .run();
  }

  return c.json({
    ok: true,
    codeId,
    revokedAt,
  });
});

app.post("/auth/device-codes/exchange", async (c) => {
  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return errorJson(c, rawBodyResult.error);
  }
  const parsedBody = parseExchangeDeviceCodeBody(rawBodyResult.value);
  if (!parsedBody.ok) {
    return errorJson(c, parsedBody.error);
  }

  const normalizedCode = normalizeDeviceAuthCode(parsedBody.value.code);
  if (normalizedCode === null) {
    return unauthorizedJson(c, {
      code: "UNAUTHORIZED",
      message:
        "Invalid device authorization code format. Issue a new code in the Web UI (/tokens).",
      retryable: false,
    });
  }

  const codeHash = await hashToken(normalizedCode);
  const row = await c.env.DB.prepare(
    "SELECT id, user_id, token_name, default_persona_id, expires_at, consumed_at, revoked_at FROM device_auth_codes WHERE code_hash = ?",
  )
    .bind(codeHash)
    .first();

  if (row === null) {
    return unauthorizedJson(c, {
      code: "UNAUTHORIZED",
      message:
        "Device authorization code is invalid. Issue a new code in the Web UI (/tokens).",
      retryable: false,
    });
  }

  const codeId = typeof row.id === "string" ? row.id : null;
  const userIdRaw = typeof row.user_id === "string" ? row.user_id : null;
  const tokenName = typeof row.token_name === "string" ? row.token_name : null;
  const expiresAt = typeof row.expires_at === "string" ? row.expires_at : "";
  const defaultPersonaId =
    typeof row.default_persona_id === "string" ? row.default_persona_id : null;
  const userId = userIdRaw !== null ? parseUserId(userIdRaw) : null;

  if (codeId === null || userId === null || tokenName === null) {
    return unauthorizedJson(c, {
      code: "UNAUTHORIZED",
      message: "Device authorization code record is invalid",
      retryable: false,
    });
  }

  if (row.revoked_at !== null) {
    return unauthorizedJson(c, {
      code: "UNAUTHORIZED",
      message:
        "Device authorization code has been revoked. Issue a new code in the Web UI (/tokens).",
      retryable: false,
    });
  }

  if (row.consumed_at !== null) {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message:
        "Device authorization code has already been used. Each code can only be exchanged once.",
      retryable: false,
    });
  }

  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    return unauthorizedJson(c, {
      code: "UNAUTHORIZED",
      message:
        "Device authorization code has expired. Issue a new code in the Web UI (/tokens).",
      retryable: false,
    });
  }

  const nowIso = new Date().toISOString();
  const consumeRes = await c.env.DB.prepare(
    "UPDATE device_auth_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND revoked_at IS NULL",
  )
    .bind(nowIso, codeId)
    .run();

  if ((consumeRes.meta?.changes ?? 0) !== 1) {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message:
        "Device authorization code has already been used. Each code can only be exchanged once.",
      retryable: false,
    });
  }

  const rawToken = `${TOKEN_PREFIX}${generateRandomHex(24)}`;
  const tokenHash = await hashToken(rawToken);
  const tokenPrefix = rawToken.slice(0, 16);
  const tokenId = `tok_${crypto.randomUUID()}`;

  await c.env.DB.prepare(
    "INSERT INTO api_tokens (id, user_id, token_hash, token_prefix, name, scope, default_persona_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      tokenId,
      userId,
      tokenHash,
      tokenPrefix,
      tokenName,
      REQUIRED_TOKEN_SCOPE,
      defaultPersonaId,
      nowIso,
    )
    .run();

  await c.env.DB.prepare(
    "UPDATE device_auth_codes SET issued_token_id = ? WHERE id = ?",
  )
    .bind(tokenId, codeId)
    .run();

  return c.json({
    token: rawToken,
    metadata: {
      id: tokenId,
      tokenPrefix,
      name: tokenName,
      scope: REQUIRED_TOKEN_SCOPE,
      defaultPersonaId,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: nowIso,
    },
    apiVersion: resolveServerApiVersion(c.env),
  });
});

app.get("/personas", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const dbResult = await c.env.DB.prepare(
    "SELECT id, owner_user_id, document_json, updated_at FROM personas WHERE owner_user_id = ? ORDER BY updated_at DESC",
  )
    .bind(auth.principal.userId)
    .all();

  const personas: PersonaDocument[] = [];
  for (const row of dbResult.results) {
    const doc = parseStoredPersonaDocument(row.document_json);
    if (doc !== null) {
      personas.push(doc);
    }
  }

  const defaultPersonaId = await findTokenDefaultPersonaId(
    c.env.DB,
    auth.principal.tokenId,
  );
  const activePersonaId =
    defaultPersonaId !== null && personas.some((p) => p.id === defaultPersonaId)
      ? defaultPersonaId
      : VANILLA_PERSONA_ID;

  return c.json({
    activePersonaId,
    personas,
    defaultVanillaPersonaId: VANILLA_PERSONA_ID,
  });
});

app.get("/personas/active", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const defaultPersonaId = await findTokenDefaultPersonaId(
    c.env.DB,
    auth.principal.tokenId,
  );
  if (defaultPersonaId !== null && defaultPersonaId !== VANILLA_PERSONA_ID) {
    const row = await c.env.DB.prepare(
      "SELECT document_json FROM personas WHERE id = ? AND owner_user_id = ?",
    )
      .bind(defaultPersonaId, auth.principal.userId)
      .first();
    const persona =
      row !== null ? parseStoredPersonaDocument(row.document_json) : null;
    if (persona !== null) {
      return c.json({ persona, isDefaultVanilla: false });
    }
  }

  return c.json({
    persona: VANILLA_PERSONA,
    isDefaultVanilla: true,
  });
});

app.get("/personas/:personaId", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const param = parsePersonaIdParam(c);
  if (!param.ok) {
    return param.response;
  }

  if (param.personaId === VANILLA_PERSONA_ID) {
    return c.json({
      persona: VANILLA_PERSONA,
      isDefaultVanilla: true,
    });
  }

  const row = await c.env.DB.prepare(
    "SELECT document_json FROM personas WHERE id = ? AND owner_user_id = ?",
  )
    .bind(param.personaId, auth.principal.userId)
    .first();
  const persona =
    row !== null ? parseStoredPersonaDocument(row.document_json) : null;
  if (persona === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Persona not found",
      retryable: false,
    });
  }

  return c.json({ persona, isDefaultVanilla: false });
});

app.post("/personas", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return errorJson(c, rawBodyResult.error);
  }
  const parsedBody = parseSavePersonaBody(rawBodyResult.value);
  if (!parsedBody.ok) {
    return errorJson(c, parsedBody.error);
  }

  const { persona, setAsActive } = parsedBody.value;
  const existing = await c.env.DB.prepare(
    "SELECT owner_user_id FROM personas WHERE id = ?",
  )
    .bind(persona.id)
    .first();

  if (existing !== null) {
    if (existing.owner_user_id !== auth.principal.userId) {
      return errorJson(c, {
        code: "CONFLICT_ACTION",
        message: "Persona ID already belongs to another user",
        retryable: false,
      });
    }
  } else {
    const countRow = await c.env.DB.prepare(
      "SELECT COUNT(*) AS count FROM personas WHERE owner_user_id = ?",
    )
      .bind(auth.principal.userId)
      .first();
    const existingCount =
      countRow !== null && typeof countRow.count === "number"
        ? countRow.count
        : 0;
    if (existingCount >= MAX_PERSONAS_PER_USER) {
      return errorJson(c, {
        code: "CONFLICT_ACTION",
        message: `Maximum persona limit (${MAX_PERSONAS_PER_USER}) reached`,
        retryable: false,
      });
    }
  }

  const updatedAt = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO personas (id, owner_user_id, name, source, schema_version, document_json, visibility, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'private', ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       source = excluded.source,
       schema_version = excluded.schema_version,
       document_json = excluded.document_json,
       visibility = excluded.visibility,
       updated_at = excluded.updated_at
     WHERE personas.owner_user_id = excluded.owner_user_id`,
  )
    .bind(
      persona.id,
      auth.principal.userId,
      persona.name,
      persona.source,
      persona.schemaVersion,
      JSON.stringify(persona),
      updatedAt,
      updatedAt,
    )
    .run();

  let isActive = false;
  if (setAsActive && auth.principal.tokenId !== undefined) {
    await c.env.DB.prepare(
      "UPDATE api_tokens SET default_persona_id = ? WHERE id = ?",
    )
      .bind(persona.id, auth.principal.tokenId)
      .run();
    isActive = true;
  } else {
    const currentDefault = await findTokenDefaultPersonaId(
      c.env.DB,
      auth.principal.tokenId,
    );
    isActive = currentDefault === persona.id;
  }

  return c.json(
    {
      personaId: persona.id,
      updatedAt,
      isActive,
    },
    existing === null ? 201 : 200,
  );
});

app.delete("/personas/:personaId", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }

  const param = parsePersonaIdParam(c);
  if (!param.ok) {
    return param.response;
  }

  if (param.personaId === VANILLA_PERSONA_ID) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Cannot delete reserved vanilla persona",
      retryable: false,
    });
  }

  const existing = await c.env.DB.prepare(
    "SELECT id FROM personas WHERE id = ? AND owner_user_id = ?",
  )
    .bind(param.personaId, auth.principal.userId)
    .first();
  if (existing === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Persona not found",
      retryable: false,
    });
  }

  await c.env.DB.prepare(
    "DELETE FROM personas WHERE id = ? AND owner_user_id = ?",
  )
    .bind(param.personaId, auth.principal.userId)
    .run();

  await c.env.DB.prepare(
    "UPDATE api_tokens SET default_persona_id = NULL WHERE user_id = ? AND default_persona_id = ?",
  )
    .bind(auth.principal.userId, param.personaId)
    .run();

  return c.json({
    ok: true,
    personaId: param.personaId,
  });
});

app.get("/villages", async (c) => {
  const originHeader = c.req.header("Origin");
  if (
    originHeader !== undefined &&
    c.env.CORS_ORIGIN !== undefined &&
    c.env.CORS_ORIGIN.trim().length > 0 &&
    !isAllowedOrigin(originHeader, c.env.CORS_ORIGIN)
  ) {
    return c.json(
      {
        code: "UNAUTHORIZED",
        message: "WebSocket origin not allowed",
        retryable: false,
      },
      403,
    );
  }

  const auth = await authenticateRequest(c.req.raw, c.env.DB, {
    uiOrigin: c.env.UI_ORIGIN,
  });
  if (auth.kind === "unauthorized") {
    return unauthorizedJson(c, auth.error);
  }

  const statusResult = parseVillageStatusListQuery(
    c.req.query("status") ?? null,
  );
  if (!statusResult.ok) {
    return errorJson(c, statusResult.error);
  }
  const limitResult = parseListLimitQuery(c.req.query("limit") ?? null);
  if (!limitResult.ok) {
    return errorJson(c, limitResult.error);
  }

  const participantParam = c.req.query("participant") ?? null;
  if (participantParam !== null && participantParam !== "me") {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "participant is invalid",
      retryable: false,
    });
  }

  const statuses = statusResult.value;

  if (participantParam === "me") {
    if (auth.kind !== "authenticated") {
      return unauthorizedJson(c, {
        code: "UNAUTHORIZED",
        message: "Authentication required",
        retryable: false,
      });
    }
    const joinedQuery =
      statuses !== null && statuses.length > 0
        ? c.env.DB.prepare(
            `SELECT vi.id, vi.title, vi.status, vi.player_count, vi.max_players, vi.created_by, vi.r2_prefix, vi.created_at, vi.archived_at, vp.player_id, vp.display_name, vp.persona_id, vp.participant_kind FROM village_players vp JOIN villages_index vi ON vi.id = vp.village_id WHERE vp.user_id = ? AND vi.status IN (${statuses.map(() => "?").join(", ")}) ORDER BY vi.created_at DESC LIMIT ?`,
          ).bind(auth.principal.userId, ...statuses, limitResult.value)
        : c.env.DB.prepare(
            "SELECT vi.id, vi.title, vi.status, vi.player_count, vi.max_players, vi.created_by, vi.r2_prefix, vi.created_at, vi.archived_at, vp.player_id, vp.display_name, vp.persona_id, vp.participant_kind FROM village_players vp JOIN villages_index vi ON vi.id = vp.village_id WHERE vp.user_id = ? ORDER BY vi.created_at DESC LIMIT ?",
          ).bind(auth.principal.userId, limitResult.value);
    const joinedResult = await joinedQuery.all();
    const joinedVillages: VillageIndexRow[] = [];
    for (const rawRow of joinedResult.results) {
      const parsed = parseVillageIndexRow(rawRow);
      if (parsed !== null) {
        joinedVillages.push(parsed);
      }
    }
    return c.json({ villages: joinedVillages });
  }
  const query =
    statuses !== null && statuses.length > 0
      ? c.env.DB.prepare(
          `SELECT id, title, status, player_count, max_players, created_by, r2_prefix, created_at, archived_at FROM villages_index WHERE status IN (${statuses.map(() => "?").join(", ")}) ORDER BY created_at DESC LIMIT ?`,
        ).bind(...statuses, limitResult.value)
      : c.env.DB.prepare(
          "SELECT id, title, status, player_count, max_players, created_by, r2_prefix, created_at, archived_at FROM villages_index ORDER BY created_at DESC LIMIT ?",
        ).bind(limitResult.value);

  const dbResult = await query.all();
  const villages: VillageIndexRow[] = [];
  for (const rawRow of dbResult.results) {
    const parsed = parseVillageIndexRow(rawRow);
    if (parsed !== null) {
      villages.push(parsed);
    }
  }
  return c.json({ villages });
});

app.post("/villages", async (c) => {
  const auth = await authenticateRequest(c.req.raw, c.env.DB, {
    uiOrigin: c.env.UI_ORIGIN,
  });
  if (auth.kind !== "authenticated") {
    return unauthorizedJson(
      c,
      auth.kind === "unauthorized"
        ? auth.error
        : {
            code: "UNAUTHORIZED",
            message: "Authentication required",
            retryable: false,
          },
    );
  }

  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return errorJson(c, rawBodyResult.error);
  }
  const parsedBody = parseCreateVillageBody(rawBodyResult.value);
  if (!parsedBody.ok) {
    return errorJson(c, parsedBody.error);
  }

  const body = parsedBody.value;
  const villageId = body.villageId ?? generateVillageId();
  const rngSeed = body.rngSeed ?? randomUint32();

  const existing = await findVillageIndexRow(c.env.DB, villageId);
  if (existing !== null) {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message: "Village already exists",
      retryable: false,
    });
  }

  const stub = getVillageStub(c.env, villageId);
  const doRes = await stub.fetch("https://village-do/internal/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      villageId,
      creatorUserId: auth.principal.userId,
      name: body.name,
      roleComposition: body.roleComposition,
      rngSeed,
      openVote: body.openVote,
      dummyDisplayName: body.dummyDisplayName,
      dayDurationMs: body.dayDurationMs,
      voteDurationMs: body.voteDurationMs,
      nightDurationMs: body.nightDurationMs,
      epilogueDurationMs: body.epilogueDurationMs,
      speechCooldownMs: body.speechCooldownMs,
      maxSpeechLength: body.maxSpeechLength,
      maxDailySpeeches: body.maxDailySpeeches,
    }),
  });

  if (!doRes.ok) {
    return forwardDoJsonResponse(doRes);
  }

  const doRawText = await doRes.text();
  const doPayload = parseJsonUnknown(doRawText);
  if (
    !isPlainObject(doPayload) ||
    typeof doPayload.playerCount !== "number" ||
    typeof doPayload.maxPlayers !== "number" ||
    typeof doPayload.status !== "string"
  ) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Unexpected response from VillageDO",
      retryable: false,
    });
  }

  await c.env.DB.prepare(
    `INSERT INTO villages_index (id, title, status, player_count, max_players, created_by, r2_prefix, created_at, archived_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, NULL)
     ON CONFLICT(id) DO NOTHING`,
  )
    .bind(
      villageId,
      body.name,
      doPayload.status,
      doPayload.playerCount,
      doPayload.maxPlayers,
      auth.principal.userId,
      new Date().toISOString(),
    )
    .run();

  return new Response(doRawText, {
    status: 201,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
});

app.get("/villages/:villageId/snapshot", async (c) => {
  const rawVillageId = c.req.param("villageId");
  const villageId =
    typeof rawVillageId === "string" ? parseVillageId(rawVillageId) : null;
  if (villageId === null) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Invalid villageId",
      retryable: false,
    });
  }

  const originHeader = c.req.header("Origin");
  if (
    originHeader !== undefined &&
    c.env.CORS_ORIGIN !== undefined &&
    c.env.CORS_ORIGIN.trim().length > 0 &&
    !isAllowedOrigin(originHeader, c.env.CORS_ORIGIN)
  ) {
    return c.json(
      {
        code: "UNAUTHORIZED",
        message: "WebSocket origin not allowed",
        retryable: false,
      },
      403,
    );
  }

  const auth = await authenticateRequest(c.req.raw, c.env.DB, {
    uiOrigin: c.env.UI_ORIGIN,
  });
  if (auth.kind === "unauthorized") {
    return unauthorizedJson(c, auth.error);
  }

  const afterSeqResult = parseAfterSeqQuery(c.req.query("afterSeq") ?? null);
  if (!afterSeqResult.ok) {
    return errorJson(c, afterSeqResult.error);
  }
  const limitResult = parseEventsLimitQuery(c.req.query("limit") ?? null);
  if (!limitResult.ok) {
    return errorJson(c, limitResult.error);
  }

  const indexRow = await findVillageIndexRow(c.env.DB, villageId);
  if (indexRow === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }

  if (isStoredInR2(indexRow)) {
    const archive = await loadArchiveFromR2(
      c.env.ARCHIVES,
      villageId,
      indexRow.r2Prefix,
    );
    if (!archive.ok) {
      return errorJson(c, archive.error);
    }
    const state = reconstructStateFromArchive(archive.summary, archive.events);
    const filtered = state.events.filter((e) => e.seq > afterSeqResult.value);
    const sliced = filtered.slice(0, limitResult.value);
    const lastSliced = sliced[sliced.length - 1];
    const trustedSystemState = projectStateForViewer(state, auth.viewer);
    const userAvatars = await loadUserAvatarsForState(c.env.DB, state);
    const personaNames = await loadPersonaNamesForState(
      c.env.DB,
      trustedSystemState,
    );
    return c.json({
      latestSeq: archive.summary.lastSeq,
      hasMoreEvents: filtered.length > limitResult.value,
      nextAfterSeq:
        lastSliced !== undefined ? lastSliced.seq : afterSeqResult.value,
      trustedSystemState,
      events: projectEventsForViewer(sliced, auth.viewer, state),
      userAvatars,
      personaNames,
    });
  }

  const includeAvatars = c.req.query("includeAvatars") !== "0";
  const stub = getVillageStub(c.env, villageId);
  const doRes = await stub.fetch(
    `https://village-do/internal/snapshot?afterSeq=${afterSeqResult.value}&limit=${limitResult.value}&includeAvatars=${includeAvatars ? "1" : "0"}`,
    {
      method: "GET",
      headers: {
        "X-Molf-Viewer": JSON.stringify(auth.viewer),
      },
    },
  );
  return forwardDoSnapshotWithAvatars(c.env.DB, doRes, includeAvatars);
});

app.get("/villages/:villageId/events", async (c) => {
  const rawVillageId = c.req.param("villageId");
  const villageId =
    typeof rawVillageId === "string" ? parseVillageId(rawVillageId) : null;
  if (villageId === null) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Invalid villageId",
      retryable: false,
    });
  }

  const auth = await authenticateRequest(c.req.raw, c.env.DB, {
    uiOrigin: c.env.UI_ORIGIN,
  });
  if (auth.kind === "unauthorized") {
    return unauthorizedJson(c, auth.error);
  }

  const afterSeqResult = parseAfterSeqQuery(c.req.query("afterSeq") ?? null);
  if (!afterSeqResult.ok) {
    return errorJson(c, afterSeqResult.error);
  }
  const limitResult = parseEventsLimitQuery(c.req.query("limit") ?? null);
  if (!limitResult.ok) {
    return errorJson(c, limitResult.error);
  }

  const indexRow = await findVillageIndexRow(c.env.DB, villageId);
  if (indexRow === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }

  if (isStoredInR2(indexRow)) {
    const archive = await loadArchiveFromR2(
      c.env.ARCHIVES,
      villageId,
      indexRow.r2Prefix,
    );
    if (!archive.ok) {
      return errorJson(c, archive.error);
    }
    const state = reconstructStateFromArchive(archive.summary, archive.events);
    const filtered = state.events.filter((e) => e.seq > afterSeqResult.value);
    const sliced = filtered.slice(0, limitResult.value);
    const lastSliced = sliced[sliced.length - 1];
    const trustedSystemState = projectStateForViewer(state, auth.viewer);
    const userAvatars = await loadUserAvatarsForState(c.env.DB, state);
    const personaNames = await loadPersonaNamesForState(
      c.env.DB,
      trustedSystemState,
    );
    return c.json({
      latestSeq: archive.summary.lastSeq,
      hasMoreEvents: filtered.length > limitResult.value,
      nextAfterSeq:
        lastSliced !== undefined ? lastSliced.seq : afterSeqResult.value,
      trustedSystemState,
      events: projectEventsForViewer(sliced, auth.viewer, state),
      userAvatars,
      personaNames,
    });
  }

  const includeAvatars = c.req.query("includeAvatars") !== "0";
  const stub = getVillageStub(c.env, villageId);
  const doRes = await stub.fetch(
    `https://village-do/internal/events?afterSeq=${afterSeqResult.value}&limit=${limitResult.value}&includeAvatars=${includeAvatars ? "1" : "0"}`,
    {
      method: "GET",
      headers: {
        "X-Molf-Viewer": JSON.stringify(auth.viewer),
      },
    },
  );
  return forwardDoSnapshotWithAvatars(c.env.DB, doRes, includeAvatars);
});

app.get("/villages/:villageId/ws", async (c) => {
  const rawVillageId = c.req.param("villageId");
  const villageId =
    typeof rawVillageId === "string" ? parseVillageId(rawVillageId) : null;
  if (villageId === null) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Invalid villageId",
      retryable: false,
    });
  }

  const originHeader = c.req.header("Origin");
  if (
    originHeader !== undefined &&
    c.env.CORS_ORIGIN !== undefined &&
    c.env.CORS_ORIGIN.trim().length > 0 &&
    !isAllowedOrigin(originHeader, c.env.CORS_ORIGIN)
  ) {
    return c.json(
      {
        code: "UNAUTHORIZED",
        message: "WebSocket origin not allowed",
        retryable: false,
      },
      403,
    );
  }

  const auth = await authenticateRequest(c.req.raw, c.env.DB, {
    uiOrigin: c.env.UI_ORIGIN,
  });
  if (auth.kind === "unauthorized") {
    return unauthorizedJson(c, auth.error);
  }

  const upgradeHeader = c.req.header("Upgrade");
  if (upgradeHeader?.toLowerCase() !== "websocket") {
    return c.json(
      {
        code: "VALIDATION_ERROR",
        message: "WebSocket upgrade required",
        retryable: false,
      },
      426,
    );
  }

  const afterSeqResult = parseAfterSeqQuery(c.req.query("afterSeq") ?? null);
  if (!afterSeqResult.ok) {
    return errorJson(c, afterSeqResult.error);
  }

  const indexRow = await findVillageIndexRow(c.env.DB, villageId);
  if (indexRow === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }
  if (indexRow.status === "archived" || indexRow.status === "abandoned") {
    return errorJson(c, {
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
  }

  const modeQuery = c.req.query("mode") === "wait" ? "wait" : "ui";
  const headers = new Headers(c.req.raw.headers);
  headers.set("X-Molf-Viewer", JSON.stringify(auth.viewer));

  const stub = getVillageStub(c.env, villageId);
  return stub.fetch(
    `https://village-do/internal/ws?afterSeq=${afterSeqResult.value}&mode=${modeQuery}`,
    {
      method: "GET",
      headers,
    },
  );
});

app.get("/villages/:villageId/archive", async (c) => {
  const rawVillageId = c.req.param("villageId");
  const villageId =
    typeof rawVillageId === "string" ? parseVillageId(rawVillageId) : null;
  if (villageId === null) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Invalid villageId",
      retryable: false,
    });
  }

  const originHeader = c.req.header("Origin");
  if (
    originHeader !== undefined &&
    c.env.CORS_ORIGIN !== undefined &&
    c.env.CORS_ORIGIN.trim().length > 0 &&
    !isAllowedOrigin(originHeader, c.env.CORS_ORIGIN)
  ) {
    return c.json(
      {
        code: "UNAUTHORIZED",
        message: "WebSocket origin not allowed",
        retryable: false,
      },
      403,
    );
  }

  const auth = await authenticateRequest(c.req.raw, c.env.DB, {
    uiOrigin: c.env.UI_ORIGIN,
  });
  if (auth.kind === "unauthorized") {
    return unauthorizedJson(c, auth.error);
  }

  const indexRow = await findVillageIndexRow(c.env.DB, villageId);
  if (indexRow === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }
  if (indexRow.status !== "archived") {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message: "Village archive is only available after archival",
      retryable: false,
    });
  }

  const archive = await loadArchiveFromR2(
    c.env.ARCHIVES,
    villageId,
    indexRow.r2Prefix,
  );
  if (!archive.ok) {
    return errorJson(c, archive.error);
  }

  return c.json({
    summary: archive.summary,
    events: archive.events,
  });
});

async function executeVillageCommand(
  c: Context<{ Bindings: Env }>,
  villageId: VillageId,
  viewer: Viewer,
  command: VillageCommand,
): Promise<
  | { readonly ok: true; readonly data: ParsedCommandResponse }
  | { readonly ok: false; readonly response: Response }
> {
  const indexRow = await findVillageIndexRow(c.env.DB, villageId);
  if (indexRow === null) {
    return {
      ok: false,
      response: errorJson(c, {
        code: "NOT_FOUND",
        message: "Village not found",
        retryable: false,
      }),
    };
  }
  if (indexRow.status === "archived" || indexRow.status === "abandoned") {
    return {
      ok: false,
      response: errorJson(c, {
        code: "VILLAGE_ENDED",
        message: "Village has already ended",
        retryable: false,
      }),
    };
  }

  const stub = getVillageStub(c.env, villageId);
  const doRes = await stub.fetch("https://village-do/internal/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command, viewer }),
  });

  if (!doRes.ok) {
    return {
      ok: false,
      response: await forwardDoJsonResponse(doRes),
    };
  }

  const rawText = await doRes.text();
  const parsed = parseCommandResponsePayload(parseJsonUnknown(rawText));
  if (parsed === null) {
    return {
      ok: false,
      response: errorJson(c, {
        code: "VALIDATION_ERROR",
        message: "Unexpected response from VillageDO",
        retryable: false,
      }),
    };
  }

  const configObj = isPlainObject(parsed.trustedSystemState.config)
    ? parsed.trustedSystemState.config
    : null;
  const compositionObj =
    configObj !== null && isPlainObject(configObj.roleComposition)
      ? configObj.roleComposition
      : null;
  let maxPlayers: number | null = null;
  if (compositionObj !== null) {
    const counts = Object.values(compositionObj);
    if (
      counts.length > 0 &&
      counts.every((value) => typeof value === "number")
    ) {
      maxPlayers = counts.reduce((sum, count) => sum + (count as number), 0);
    }
  }
  const indexChanged =
    parsed.status !== indexRow.status ||
    parsed.playerCount !== indexRow.playerCount ||
    (maxPlayers !== null && maxPlayers !== indexRow.maxPlayers);
  if (indexChanged) {
    await c.env.DB.prepare(
      "UPDATE villages_index SET status = ?, player_count = ?, max_players = COALESCE(?, max_players) WHERE id = ?",
    )
      .bind(parsed.status, parsed.playerCount, maxPlayers, villageId)
      .run();
  }

  return { ok: true, data: parsed };
}

async function prepareAuthenticatedCommand(
  c: Context<{ Bindings: Env }>,
): Promise<
  | {
      readonly ok: true;
      readonly villageId: VillageId;
      readonly principal: Extract<
        Awaited<ReturnType<typeof authenticateRequest>>,
        { readonly kind: "authenticated" }
      >["principal"];
      readonly viewer: Viewer;
      readonly body: unknown;
    }
  | { readonly ok: false; readonly response: Response }
> {
  const rawVillageId = c.req.param("villageId");
  const villageId =
    typeof rawVillageId === "string" ? parseVillageId(rawVillageId) : null;
  if (villageId === null) {
    return {
      ok: false,
      response: errorJson(c, {
        code: "VALIDATION_ERROR",
        message: "Invalid villageId",
        retryable: false,
      }),
    };
  }

  const auth = await authenticateRequest(c.req.raw, c.env.DB, {
    uiOrigin: c.env.UI_ORIGIN,
  });
  if (auth.kind !== "authenticated") {
    return {
      ok: false,
      response: unauthorizedJson(
        c,
        auth.kind === "unauthorized"
          ? auth.error
          : {
              code: "UNAUTHORIZED",
              message: "Authentication required",
              retryable: false,
            },
      ),
    };
  }

  const rawBodyResult = await readJsonBody(c.req.raw);
  if (!rawBodyResult.ok) {
    return { ok: false, response: errorJson(c, rawBodyResult.error) };
  }

  return {
    ok: true,
    villageId,
    principal: auth.principal,
    viewer: auth.viewer,
    body: rawBodyResult.value,
  };
}

app.post("/villages/:villageId/join", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseJoinVillageBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  if (parsed.value.avatarUrl !== undefined) {
    await setUserAvatarUrl(
      c.env.DB,
      prep.principal.userId,
      parsed.value.avatarUrl,
    );
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "join_village",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    displayName: parsed.value.displayName,
    participantKind: parsed.value.participantKind,
    hopeRole: parsed.value.hopeRole,
    personaId: parsed.value.personaId,
  });
  if (!res.ok) {
    return res.response;
  }

  const joinedEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "player_joined",
  );
  const youObj = isPlainObject(res.data.trustedSystemState.you)
    ? res.data.trustedSystemState.you
    : null;
  const playerId =
    joinedEvent !== null &&
    isPlainObject(joinedEvent.payload) &&
    typeof joinedEvent.payload.playerId === "string"
      ? joinedEvent.payload.playerId
      : youObj !== null && typeof youObj.playerId === "string"
        ? youObj.playerId
        : null;
  const appliedEventSeq =
    joinedEvent !== null && typeof joinedEvent.seq === "number"
      ? joinedEvent.seq
      : null;

  return c.json({
    villageId: prep.villageId,
    playerId,
    status: res.data.status,
    appliedEventSeq,
    playerCount: res.data.playerCount,
    trustedSystemState: res.data.trustedSystemState,
    events: res.data.emittedEvents,
  });
});

app.post("/villages/:villageId/leave", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseLeaveBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "leave_village",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
  });
  if (!res.ok) {
    return res.response;
  }

  const leftEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "player_left",
  );
  return c.json({
    villageId: prep.villageId,
    status: res.data.status,
    appliedEventSeq:
      leftEvent !== null && typeof leftEvent.seq === "number"
        ? leftEvent.seq
        : null,
    playerCount: res.data.playerCount,
    trustedSystemState: res.data.trustedSystemState,
    events: res.data.emittedEvents,
  });
});

app.post("/villages/:villageId/start", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseStartBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const startedByAdmin = await isAdminUserId(c, prep.principal.userId);
  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "start_game",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    startedByAdmin,
  });
  if (!res.ok) {
    return res.response;
  }

  const startedEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "game_started",
  );
  return c.json({
    villageId: prep.villageId,
    status: res.data.status,
    phase: res.data.phase,
    dayNumber: res.data.dayNumber,
    phaseEndsAt: res.data.phaseEndsAt,
    appliedEventSeq:
      startedEvent !== null && typeof startedEvent.seq === "number"
        ? startedEvent.seq
        : null,
    trustedSystemState: res.data.trustedSystemState,
    events: res.data.emittedEvents,
  });
});

app.post("/villages/:villageId/settings", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseUpdateVillageSettingsBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "update_village_settings",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    dayDurationMs: parsed.value.dayDurationMs,
    voteDurationMs: parsed.value.voteDurationMs,
    nightDurationMs: parsed.value.nightDurationMs,
    openVote: parsed.value.openVote,
    roleComposition: parsed.value.roleComposition,
  });
  if (!res.ok) {
    return res.response;
  }

  const updatedEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "village_settings_updated",
  );
  return c.json({
    villageId: prep.villageId,
    status: res.data.status,
    appliedEventSeq:
      updatedEvent !== null && typeof updatedEvent.seq === "number"
        ? updatedEvent.seq
        : null,
    trustedSystemState: res.data.trustedSystemState,
    events: res.data.emittedEvents,
  });
});

app.post("/villages/:villageId/speeches", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseSpeechBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "post_speech",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    channel: parsed.value.channel,
    content: parsed.value.content,
    replyToSeq: parsed.value.replyToSeq,
  });
  if (!res.ok) {
    return res.response;
  }

  const speechEvent = res.data.emittedEvents[0] ?? null;
  const seq =
    speechEvent !== null && typeof speechEvent.seq === "number"
      ? speechEvent.seq
      : null;
  const occurredAt =
    speechEvent !== null && typeof speechEvent.occurredAt === "string"
      ? speechEvent.occurredAt
      : null;

  return c.json({
    villageId: prep.villageId,
    seq,
    occurredAt,
    appliedEventSeq: seq,
    status: res.data.status,
    phase: res.data.phase,
    dayNumber: res.data.dayNumber,
  });
});

app.post("/villages/:villageId/votes", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseVoteBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "cast_vote",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    targetPlayerId: parsed.value.targetPlayerId,
  });
  if (!res.ok) {
    return res.response;
  }

  const voteEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "vote_submitted",
  );
  const seq =
    voteEvent !== null && typeof voteEvent.seq === "number"
      ? voteEvent.seq
      : null;
  const fastForwarded =
    findEmittedEventByKind(res.data.emittedEvents, "phase_changed") !== null ||
    findEmittedEventByKind(res.data.emittedEvents, "game_ended") !== null;

  return c.json({
    villageId: prep.villageId,
    seq,
    targetPlayerId: parsed.value.targetPlayerId,
    appliedEventSeq: seq,
    status: res.data.status,
    phase: res.data.phase,
    dayNumber: res.data.dayNumber,
    fastForwarded,
  });
});

app.post("/villages/:villageId/night-actions", async (c) => {
  const prep = await prepareAuthenticatedCommand(c);
  if (!prep.ok) {
    return prep.response;
  }
  const parsed = parseNightActionBody(prep.body);
  if (!parsed.ok) {
    return errorJson(c, parsed.error);
  }

  const res = await executeVillageCommand(c, prep.villageId, prep.viewer, {
    kind: "submit_night_action",
    clientActionId: parsed.value.clientActionId,
    actor: prep.principal,
    actionKind: parsed.value.actionKind,
    targetPlayerId: parsed.value.targetPlayerId,
  });
  if (!res.ok) {
    return res.response;
  }

  const actionEvent = findEmittedEventByKind(
    res.data.emittedEvents,
    "night_action_submitted",
  );
  const seq =
    actionEvent !== null && typeof actionEvent.seq === "number"
      ? actionEvent.seq
      : null;

  return c.json({
    villageId: prep.villageId,
    seq,
    actionKind: parsed.value.actionKind,
    targetPlayerId: parsed.value.targetPlayerId,
    appliedEventSeq: seq,
    status: res.data.status,
    phase: res.data.phase,
    dayNumber: res.data.dayNumber,
  });
});

// 村のアーカイブ操作を許可するDiscordユーザーID（運営者）。
// Env の ARCHIVE_ADMIN_DISCORD_USER_ID で上書きできる。
const DEFAULT_ARCHIVE_ADMIN_DISCORD_USER_ID = "278096992876494849";

async function isAdminUserId(
  c: Context<{ Bindings: Env }>,
  userId: string,
): Promise<boolean> {
  const adminDiscordUserId =
    c.env.ARCHIVE_ADMIN_DISCORD_USER_ID ??
    DEFAULT_ARCHIVE_ADMIN_DISCORD_USER_ID;
  const userRow = await c.env.DB.prepare(
    "SELECT discord_user_id FROM users WHERE id = ?",
  )
    .bind(userId)
    .first();
  return (
    userRow !== null &&
    typeof userRow.discord_user_id === "string" &&
    userRow.discord_user_id === adminDiscordUserId
  );
}

async function requireAdminPrincipal(
  c: Context<{ Bindings: Env }>,
  forbiddenMessage: string,
): Promise<
  | {
      readonly ok: true;
      readonly principal: AuthenticatedAuthResult["principal"];
    }
  | { readonly ok: false; readonly response: Response }
> {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth;
  }
  if (!(await isAdminUserId(c, auth.principal.userId))) {
    return {
      ok: false,
      response: errorJson(c, {
        code: "FORBIDDEN_ROLE",
        message: forbiddenMessage,
        retryable: false,
      }),
    };
  }
  return { ok: true, principal: auth.principal };
}

app.post("/villages/:villageId/archive", async (c) => {
  const rawVillageId = c.req.param("villageId");
  const villageId =
    typeof rawVillageId === "string" ? parseVillageId(rawVillageId) : null;
  if (villageId === null) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: "Invalid villageId",
      retryable: false,
    });
  }

  const admin = await requireAdminPrincipal(
    c,
    "Village archive is restricted to the administrator",
  );
  if (!admin.ok) {
    return admin.response;
  }

  const indexRow = await findVillageIndexRow(c.env.DB, villageId);
  if (indexRow === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }

  if (isStoredInR2(indexRow)) {
    return c.json({
      ok: true,
      status: indexRow.status,
      r2Prefix: indexRow.r2Prefix ?? `archives/${villageId}`,
    });
  }

  const stub = getVillageStub(c.env, villageId);
  const doRes = await stub.fetch("https://village-do/internal/archive", {
    method: "POST",
  });
  return forwardDoJsonResponse(doRes);
});

// 運営からのシステムメッセージ配信（管理者のみ）。
// 村スコープはその村のイベント列へ system_message として流し、全村スコープは
// 募集中・対戦中の村すべてへ同じイベントを配信する。配信と監査記録を残す。

interface SystemMessageRecipient {
  readonly villageId: string;
  readonly title: string;
  readonly status: string;
  readonly deliverable: boolean;
}

interface SystemMessageInput {
  readonly scope: "all" | "village";
  readonly villageId: VillageId | null;
  readonly title: string;
  readonly body: string;
  readonly expiresAt: string | null;
}

async function parseSystemMessageInput(
  c: Context<{ Bindings: Env }>,
): Promise<
  | { readonly ok: true; readonly value: SystemMessageInput }
  | { readonly ok: false; readonly response: Response }
> {
  const fail = (message: string) => ({
    ok: false as const,
    response: errorJson(c, {
      code: "VALIDATION_ERROR",
      message,
      retryable: false,
    }),
  });
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return fail("Invalid JSON body");
  }
  if (!isPlainObject(raw)) {
    return fail("Request body must be an object");
  }
  const scope = raw.scope;
  if (scope !== "all" && scope !== "village") {
    return fail("scope must be 'all' or 'village'");
  }
  if (
    typeof raw.title !== "string" ||
    raw.title.length === 0 ||
    raw.title.length > 200
  ) {
    return fail("title must be a non-empty string of at most 200 characters");
  }
  if (
    typeof raw.body !== "string" ||
    raw.body.length === 0 ||
    raw.body.length > 4000
  ) {
    return fail("body must be a non-empty string of at most 4000 characters");
  }
  let villageId: VillageId | null = null;
  if (scope === "village") {
    if (typeof raw.villageId !== "string") {
      return fail("villageId is required for village scope");
    }
    villageId = parseVillageId(raw.villageId);
    if (villageId === null) {
      return fail("Invalid villageId");
    }
  }
  let expiresAt: string | null = null;
  if (raw.expiresAt !== undefined && raw.expiresAt !== null) {
    if (typeof raw.expiresAt !== "string") {
      return fail("expiresAt must be an ISO string or null");
    }
    const expiresMs = Date.parse(raw.expiresAt);
    if (Number.isNaN(expiresMs)) {
      return fail("Invalid expiresAt");
    }
    if (expiresMs <= Date.now()) {
      return fail("expiresAt must be in the future");
    }
    expiresAt = raw.expiresAt;
  }
  return {
    ok: true,
    value: { scope, villageId, title: raw.title, body: raw.body, expiresAt },
  };
}

async function listSystemMessageRecipients(
  db: D1Database,
  input: SystemMessageInput,
): Promise<readonly SystemMessageRecipient[] | null> {
  if (input.scope === "all") {
    const { results } = await db
      .prepare(
        "SELECT id, title, status FROM villages_index WHERE status IN ('recruiting', 'playing') ORDER BY created_at ASC LIMIT 1000",
      )
      .all();
    const recipients: SystemMessageRecipient[] = [];
    for (const row of results) {
      if (
        isPlainObject(row) &&
        typeof row.id === "string" &&
        typeof row.title === "string" &&
        typeof row.status === "string"
      ) {
        recipients.push({
          villageId: row.id,
          title: row.title,
          status: row.status,
          deliverable: true,
        });
      }
    }
    return recipients;
  }
  if (input.villageId === null) {
    return [];
  }
  const row = await findVillageIndexRow(db, input.villageId);
  if (row === null) {
    return null;
  }
  return [
    {
      villageId: row.id,
      title: row.title,
      status: row.status,
      deliverable:
        row.status === "recruiting" ||
        row.status === "playing" ||
        row.status === "epilogue",
    },
  ];
}

app.post("/admin/system-messages/preview", async (c) => {
  const admin = await requireAdminPrincipal(
    c,
    "System message broadcast is restricted to the administrator",
  );
  if (!admin.ok) {
    return admin.response;
  }
  const parsed = await parseSystemMessageInput(c);
  if (!parsed.ok) {
    return parsed.response;
  }
  const recipients = await listSystemMessageRecipients(c.env.DB, parsed.value);
  if (recipients === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }
  return c.json({
    scope: parsed.value.scope,
    villageId: parsed.value.villageId,
    title: parsed.value.title,
    expiresAt: parsed.value.expiresAt,
    recipientCount: recipients.length,
    recipients,
  });
});

app.post("/admin/system-messages", async (c) => {
  const admin = await requireAdminPrincipal(
    c,
    "System message broadcast is restricted to the administrator",
  );
  if (!admin.ok) {
    return admin.response;
  }
  const parsed = await parseSystemMessageInput(c);
  if (!parsed.ok) {
    return parsed.response;
  }
  const input = parsed.value;
  const recipients = await listSystemMessageRecipients(c.env.DB, input);
  if (recipients === null) {
    return errorJson(c, {
      code: "NOT_FOUND",
      message: "Village not found",
      retryable: false,
    });
  }

  const broadcastId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  await c.env.DB.prepare(
    "INSERT INTO system_broadcasts (id, title, body, scope, village_id, expires_at, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      broadcastId,
      input.title,
      input.body,
      input.scope,
      input.villageId,
      input.expiresAt,
      admin.principal.userId,
      nowIso,
    )
    .run();

  const deliveries: {
    villageId: string;
    status: string;
    seq: number | null;
  }[] = [];
  for (const recipient of recipients) {
    const recipientVillageId = parseVillageId(recipient.villageId);
    if (!recipient.deliverable || recipientVillageId === null) {
      await c.env.DB.prepare(
        "INSERT INTO system_deliveries (broadcast_id, village_id, event_seq, status, detail, delivered_at) VALUES (?, ?, NULL, 'skipped', ?, ?)",
      )
        .bind(
          broadcastId,
          recipient.villageId,
          `Village status ${recipient.status} is not deliverable`,
          nowIso,
        )
        .run();
      deliveries.push({
        villageId: recipient.villageId,
        status: "skipped",
        seq: null,
      });
      continue;
    }
    let status = "failed";
    let seq: number | null = null;
    let detail: string | null = null;
    try {
      const stub = getVillageStub(c.env, recipientVillageId);
      const doRes = await stub.fetch(
        "https://village-do/internal/system-message",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messageId: broadcastId,
            title: input.title,
            body: input.body,
            expiresAt: input.expiresAt,
          }),
        },
      );
      if (doRes.ok) {
        const doBody: unknown = await doRes.json().catch(() => null);
        if (isPlainObject(doBody) && typeof doBody.seq === "number") {
          status = "delivered";
          seq = doBody.seq;
        } else {
          detail = "Invalid Durable Object response";
        }
      } else {
        detail = `Durable Object responded HTTP ${doRes.status}`;
      }
    } catch {
      detail = "Durable Object request failed";
    }
    await c.env.DB.prepare(
      "INSERT INTO system_deliveries (broadcast_id, village_id, event_seq, status, detail, delivered_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
      .bind(broadcastId, recipient.villageId, seq, status, detail, nowIso)
      .run();
    deliveries.push({ villageId: recipient.villageId, status, seq });
  }

  return c.json({
    ok: true,
    broadcastId,
    scope: input.scope,
    villageId: input.villageId,
    createdAt: nowIso,
    deliveredCount: deliveries.filter((d) => d.status === "delivered").length,
    failedCount: deliveries.filter((d) => d.status === "failed").length,
    skippedCount: deliveries.filter((d) => d.status === "skipped").length,
    deliveries,
  });
});

app.get("/admin/system-messages", async (c) => {
  const admin = await requireAdminPrincipal(
    c,
    "System message broadcast is restricted to the administrator",
  );
  if (!admin.ok) {
    return admin.response;
  }
  const { results } = await c.env.DB.prepare(
    "SELECT id, title, body, scope, village_id, expires_at, created_by_user_id, created_at FROM system_broadcasts ORDER BY created_at DESC LIMIT 50",
  ).all();
  const broadcasts: Record<string, unknown>[] = [];
  for (const row of results) {
    if (!isPlainObject(row) || typeof row.id !== "string") {
      continue;
    }
    const { results: deliveryRows } = await c.env.DB.prepare(
      "SELECT village_id, event_seq, status, detail, delivered_at FROM system_deliveries WHERE broadcast_id = ? ORDER BY village_id ASC",
    )
      .bind(row.id)
      .all();
    broadcasts.push({
      id: row.id,
      title: row.title,
      body: row.body,
      scope: row.scope,
      villageId: row.village_id,
      expiresAt: row.expires_at,
      createdByUserId: row.created_by_user_id,
      createdAt: row.created_at,
      deliveries: deliveryRows,
    });
  }
  return c.json({ broadcasts });
});

export default app;
