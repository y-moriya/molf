import { parseUserId } from "@molf/engine";
import { Hono } from "hono";
import {
  DEVICE_CODE_TTL_SECONDS,
  generateDeviceAuthCode,
  hashToken,
  normalizeDeviceAuthCode,
  REQUIRED_TOKEN_SCOPE,
} from "../auth";
import type { Env } from "../env";
import {
  errorJson,
  issueApiToken,
  readJsonBody,
  requireAuthenticatedPrincipal,
  resolveServerApiVersion,
  runInBackground,
  unauthorizedJson,
} from "../http/context";
import {
  parseCreateApiTokenBody,
  parseCreateDeviceCodeBody,
  parseExchangeDeviceCodeBody,
} from "../validation";

const MAX_PENDING_DEVICE_CODES_PER_USER = 10;
const MAX_ACTIVE_TOKENS_PER_USER = 50;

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

export const tokenRoutes = new Hono<{ Bindings: Env }>();

tokenRoutes.get("/tokens", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }
  const dbResult = await c.env.DB.prepare(
    "SELECT id, token_prefix, name, scope, default_persona_id, last_used_at, revoked_at, created_at FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC LIMIT 100",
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

tokenRoutes.post("/tokens", async (c) => {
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

  const countRow = await c.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL",
  )
    .bind(auth.principal.userId)
    .first();
  const activeCount =
    countRow !== null && typeof countRow.count === "number"
      ? countRow.count
      : 0;
  if (activeCount >= MAX_ACTIVE_TOKENS_PER_USER) {
    return errorJson(c, {
      code: "VALIDATION_ERROR",
      message: `Maximum active API token limit (${MAX_ACTIVE_TOKENS_PER_USER}) reached. Revoke unused tokens before creating a new one.`,
      retryable: false,
    });
  }

  const issued = await issueApiToken(c.env.DB, {
    userId: auth.principal.userId,
    name: parsedBody.value.name,
    defaultPersonaId: parsedBody.value.defaultPersonaId ?? null,
  });

  return c.json(issued, 201);
});

tokenRoutes.delete("/tokens/:tokenId", async (c) => {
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

tokenRoutes.get("/auth/device-codes", async (c) => {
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

tokenRoutes.post("/auth/device-codes", async (c) => {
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
  runInBackground(
    c,
    c.env.DB.prepare("DELETE FROM device_auth_codes WHERE expires_at < ?")
      .bind(nowIso)
      .run(),
  );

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

tokenRoutes.delete("/auth/device-codes/:codeId", async (c) => {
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

tokenRoutes.post("/auth/device-codes/exchange", async (c) => {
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

  const issued = await issueApiToken(c.env.DB, {
    userId,
    name: tokenName,
    defaultPersonaId,
    createdAt: nowIso,
  });

  await c.env.DB.prepare(
    "UPDATE device_auth_codes SET issued_token_id = ? WHERE id = ?",
  )
    .bind(issued.metadata.id, codeId)
    .run();

  return c.json({
    ...issued,
    apiVersion: resolveServerApiVersion(c.env),
  });
});
