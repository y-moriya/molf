import { parseUserId } from "@molf/engine";
import { Hono } from "hono";
import {
  buildClearOAuthTxCookieHeader,
  buildClearSessionCookieHeader,
  buildOAuthTxCookieHeader,
  buildSessionCookieHeader,
  computePkceChallengeS256,
  encodeBase64Url,
  generateRandomHex,
  hashToken,
  isHttpsRequest,
  OAUTH_TX_TTL_SECONDS,
  parseCookies,
  resolveOAuthTxCookieName,
  SESSION_PREFIX,
  SESSION_TTL_SECONDS,
  timingSafeEqualString,
} from "../auth";
import type { Env } from "../env";
import {
  type AppContext,
  authenticateFromContext,
  errorJson,
  isAdminDiscordUserId,
  readJsonBody,
  requireAuthenticatedPrincipal,
  runInBackground,
  setUserAvatarUrl,
} from "../http/context";
import {
  isPlainObject,
  parseJsonUnknown,
  parseSetAvatarUrlBody,
} from "../validation";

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

function resolveUiBaseOrigin(c: AppContext): URL {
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

function resolveDiscordRedirectUri(c: AppContext): string {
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
  c: AppContext,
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

const DISCORD_FETCH_TIMEOUT_MS = 10_000;

function resolveDiscordCredentials(c: AppContext): {
  readonly clientId: string;
  readonly clientSecret: string;
} | null {
  const clientId = c.env.DISCORD_CLIENT_ID?.trim();
  const clientSecret = c.env.DISCORD_CLIENT_SECRET?.trim();
  if (
    clientId === undefined ||
    clientId.length === 0 ||
    clientSecret === undefined ||
    clientSecret.length === 0
  ) {
    return null;
  }
  return { clientId, clientSecret };
}

function parseOAuthTxCookie(raw: string | undefined): OAuthTxPayload | null {
  if (raw === undefined || raw.length === 0) {
    return null;
  }
  try {
    const parsed = parseJsonUnknown(raw);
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

export const authRoutes = new Hono<{ Bindings: Env }>();

authRoutes.get("/auth/discord", async (c) => {
  const credentials = resolveDiscordCredentials(c);
  if (credentials === null) {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message: "Discord OAuth is not configured on this server",
      retryable: false,
    });
  }
  const { clientId } = credentials;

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

authRoutes.get("/auth/discord/callback", async (c) => {
  const useHostPrefix = isHttpsRequest(c.req.raw, c.env.UI_ORIGIN);
  const credentials = resolveDiscordCredentials(c);
  if (credentials === null) {
    return errorJson(c, {
      code: "CONFLICT_ACTION",
      message: "Discord OAuth is not configured on this server",
      retryable: false,
    });
  }
  const { clientId, clientSecret } = credentials;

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
      signal: AbortSignal.timeout(DISCORD_FETCH_TIMEOUT_MS),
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
      signal: AbortSignal.timeout(DISCORD_FETCH_TIMEOUT_MS),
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
  runInBackground(
    c,
    c.env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?")
      .bind(nowIso)
      .run(),
  );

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

authRoutes.post("/auth/logout", async (c) => {
  const useHostPrefix = isHttpsRequest(c.req.raw, c.env.UI_ORIGIN);
  const auth = await authenticateFromContext(c);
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

authRoutes.get("/me", async (c) => {
  const auth = await requireAuthenticatedPrincipal(c);
  if (!auth.ok) {
    return auth.response;
  }
  const row = await c.env.DB.prepare(
    "SELECT id, discord_user_id, display_name, avatar_url, role, created_at FROM users WHERE id = ?",
  )
    .bind(auth.principal.userId)
    .first();

  const discordUserId =
    row !== null && typeof row.discord_user_id === "string"
      ? row.discord_user_id
      : null;

  return c.json({
    user: {
      userId: auth.principal.userId,
      discordUserId,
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
      isAdmin: isAdminDiscordUserId(c.env, discordUserId),
    },
  });
});

authRoutes.post("/me/avatar-url", async (c) => {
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
