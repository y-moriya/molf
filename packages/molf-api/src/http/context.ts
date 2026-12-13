import {
  type ApiError,
  MOLF_API_VERSION,
  parseVillageId,
  type UserId,
  type Viewer,
  type VillageId,
  type VillageStatus,
} from "@molf/engine";
import type { Context } from "hono";
import {
  authenticateRequest,
  buildClearSessionCookieHeader,
  generateRandomHex,
  hashToken,
  isAllowedOrigin,
  isHttpsRequest,
  REQUIRED_TOKEN_SCOPE,
  TOKEN_PREFIX,
} from "../auth";
import type { Env } from "../env";
import {
  errorCodeToHttpStatus,
  isPlainObject,
  parseJsonUnknown,
  parseVillageStatusValue,
} from "../validation";

export type AppContext = Context<{ Bindings: Env }>;

export type AuthenticatedAuthResult = Extract<
  Awaited<ReturnType<typeof authenticateRequest>>,
  { readonly kind: "authenticated" }
>;

export interface VillageIndexRow {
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

export function parseVillageIndexRow(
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

export async function findVillageIndexRow(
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

export function isStoredInR2(indexRow: VillageIndexRow): boolean {
  return indexRow.r2Prefix !== null || indexRow.status === "archived";
}

export function getVillageStub(
  env: Env,
  villageId: VillageId,
): DurableObjectStub {
  const id = env.VILLAGE_DO.idFromName(villageId);
  return env.VILLAGE_DO.get(id);
}

export function errorJson(_c: AppContext, error: ApiError): Response {
  return new Response(JSON.stringify(error), {
    status: errorCodeToHttpStatus(error.code),
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export function unauthorizedJson(
  c: AppContext,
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

export function runInBackground(
  c: AppContext,
  promise: Promise<unknown>,
): void {
  try {
    c.executionCtx.waitUntil(promise);
  } catch {
    void promise.catch(() => {});
  }
}

export function authenticateFromContext(c: AppContext) {
  return authenticateRequest(c.req.raw, c.env.DB, {
    uiOrigin: c.env.UI_ORIGIN,
    waitUntil: (promise) => runInBackground(c, promise),
  });
}

export async function requireAuthenticatedPrincipal(c: AppContext): Promise<
  | {
      readonly ok: true;
      readonly principal: AuthenticatedAuthResult["principal"];
      readonly viewer: Viewer;
      readonly sessionId?: string | undefined;
    }
  | { readonly ok: false; readonly response: Response }
> {
  const auth = await authenticateFromContext(c);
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

export function requireAllowedOrigin(c: AppContext): Response | null {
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
  return null;
}

export function requireVillageIdParam(
  c: AppContext,
):
  | { readonly ok: true; readonly villageId: VillageId }
  | { readonly ok: false; readonly response: Response } {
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
  return { ok: true, villageId };
}

// 村のアーカイブ操作やシステムメッセージ配信を許可するDiscordユーザーID（運営者）。
// Env の ARCHIVE_ADMIN_DISCORD_USER_ID で上書きできる。
const DEFAULT_ARCHIVE_ADMIN_DISCORD_USER_ID = "278096992876494849";

export function isAdminDiscordUserId(
  env: Env,
  discordUserId: string | null,
): boolean {
  if (discordUserId === null) {
    return false;
  }
  const adminDiscordUserId =
    env.ARCHIVE_ADMIN_DISCORD_USER_ID ?? DEFAULT_ARCHIVE_ADMIN_DISCORD_USER_ID;
  return discordUserId === adminDiscordUserId;
}

export async function isAdminUserId(
  c: AppContext,
  userId: string,
): Promise<boolean> {
  const userRow = await c.env.DB.prepare(
    "SELECT discord_user_id FROM users WHERE id = ?",
  )
    .bind(userId)
    .first();
  const discordUserId =
    userRow !== null && typeof userRow.discord_user_id === "string"
      ? userRow.discord_user_id
      : null;
  return isAdminDiscordUserId(c.env, discordUserId);
}

export async function requireAdminPrincipal(
  c: AppContext,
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

export interface IssuedApiTokenResult {
  readonly token: string;
  readonly metadata: {
    readonly id: string;
    readonly tokenPrefix: string;
    readonly name: string;
    readonly scope: string;
    readonly defaultPersonaId: string | null;
    readonly lastUsedAt: null;
    readonly revokedAt: null;
    readonly createdAt: string;
  };
}

export async function issueApiToken(
  db: D1Database,
  params: {
    readonly userId: UserId;
    readonly name: string;
    readonly defaultPersonaId: string | null;
    readonly createdAt?: string | undefined;
  },
): Promise<IssuedApiTokenResult> {
  const rawToken = `${TOKEN_PREFIX}${generateRandomHex(24)}`;
  const tokenHash = await hashToken(rawToken);
  const tokenPrefix = rawToken.slice(0, 16);
  const tokenId = `tok_${crypto.randomUUID()}`;
  const createdAt = params.createdAt ?? new Date().toISOString();

  await db
    .prepare(
      "INSERT INTO api_tokens (id, user_id, token_hash, token_prefix, name, scope, default_persona_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      tokenId,
      params.userId,
      tokenHash,
      tokenPrefix,
      params.name,
      REQUIRED_TOKEN_SCOPE,
      params.defaultPersonaId,
      createdAt,
    )
    .run();

  return {
    token: rawToken,
    metadata: {
      id: tokenId,
      tokenPrefix,
      name: params.name,
      scope: REQUIRED_TOKEN_SCOPE,
      defaultPersonaId: params.defaultPersonaId,
      lastUsedAt: null,
      revokedAt: null,
      createdAt,
    },
  };
}

export async function readJsonBody(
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

export async function setUserAvatarUrl(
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

export function resolveServerApiVersion(env: Env): string {
  const override = env.API_VERSION_OVERRIDE?.trim();
  return override !== undefined && override.length > 0
    ? override
    : MOLF_API_VERSION;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value);
}
