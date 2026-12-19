import {
  MOLF_API_VERSION,
  MOLF_API_VERSION_HEADER,
  MOLF_CLIENT_API_VERSION_HEADER,
  type PlayerId,
  parsePersonaId,
  parseUserId,
  parseVillageId,
} from "@molf/engine";
import {
  createPersonaDraftFromVanilla,
  type PersonaDocument,
  VANILLA_PERSONA,
  VANILLA_PERSONA_ID,
} from "@molf/persona";
import { describe, expect, it } from "vitest";
import app from "./app";
import {
  authenticateRequest,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  computePkceChallengeS256,
  extractBearerToken,
  hashToken,
  LOCAL_OAUTH_TX_COOKIE_NAME,
  LOCAL_SESSION_COOKIE_NAME,
  OAUTH_TX_COOKIE_NAME,
  REQUIRED_TOKEN_SCOPE,
  SESSION_COOKIE_NAME,
  TOKEN_PREFIX,
} from "./auth";
import type { ArchiveSummary, Env } from "./env";
import {
  errorCodeToHttpStatus,
  parseAfterSeqQuery,
  parseCreateVillageBody,
  parseEventsLimitQuery,
  parseGameEventEnvelope,
  parseJoinVillageBody,
  parseLeaveBody,
  parseNightActionBody,
  parseSavePersonaBody,
  parseSpeechBody,
  parseStartBody,
  parseVillageStatusListQuery,
  parseVoteBody,
} from "./validation";

interface MockTokenRecord {
  id: string;
  user_id: string;
  token_hash: string;
  token_prefix?: string;
  name?: string;
  scope: string;
  default_persona_id: string | null;
  revoked_at: string | null;
  last_used_at: string | null;
  created_at?: string;
}

interface MockUserRow {
  id: string;
  discord_user_id: string | null;
  display_name: string;
  avatar_url: string | null;
  role: string;
  created_at: string;
}

interface MockSessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  created_at: string;
}

interface MockPersonaRow {
  id: string;
  owner_user_id: string;
  name: string;
  source: string;
  schema_version: number;
  document_json: string;
  visibility: string;
  created_at: string;
  updated_at: string;
}

interface MockDeviceAuthCodeRow {
  id: string;
  user_id: string;
  code_hash: string;
  code_hint: string;
  token_name: string;
  default_persona_id: string | null;
  expires_at: string;
  consumed_at: string | null;
  revoked_at: string | null;
  issued_token_id: string | null;
  created_at: string;
}

interface MockVillagePlayerRow {
  village_id: string;
  player_id: string;
  user_id: string | null;
  display_name: string;
  persona_id: string | null;
  participant_kind: string;
}

interface MockVillageRow {
  id: string;
  title: string;
  status: string;
  player_count: number;
  max_players: number;
  created_by: string;
  r2_prefix: string | null;
  created_at: string;
  archived_at: string | null;
}

class MockD1PreparedStatement implements D1PreparedStatement {
  private readonly query: string;
  private readonly db: MockD1Database;
  private readonly bindings: unknown[];

  constructor(db: MockD1Database, query: string, bindings: unknown[] = []) {
    this.db = db;
    this.query = query;
    this.bindings = bindings;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new MockD1PreparedStatement(this.db, this.query, values);
  }

  async first<T = unknown>(colName: string): Promise<T | null>;
  async first<T = Record<string, unknown>>(): Promise<T | null>;
  async first(colName?: string): Promise<unknown> {
    const row = this.db.executeFirst(this.query, this.bindings);
    if (row === null) {
      return null;
    }
    if (colName !== undefined) {
      return row[colName] ?? null;
    }
    return row;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const changes = this.db.executeRun(this.query, this.bindings);
    return {
      results: [],
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: 0,
        rows_written: changes,
        last_row_id: 0,
        changed_db: changes > 0,
        changes,
      },
    };
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const rows = this.db.executeAll(this.query, this.bindings);
    return {
      results: rows as T[],
      success: true,
      meta: {
        duration: 0,
        size_after: 0,
        rows_read: rows.length,
        rows_written: 0,
        last_row_id: 0,
        changed_db: false,
        changes: 0,
      },
    };
  }

  async raw<T = unknown[]>(options: {
    columnNames: true;
  }): Promise<[string[], ...T[]]>;
  async raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  async raw(): Promise<unknown[]> {
    return [];
  }
}

class MockD1Database implements D1Database {
  readonly tokens: MockTokenRecord[] = [];
  readonly deviceCodes: MockDeviceAuthCodeRow[] = [];
  readonly users: MockUserRow[] = [];
  readonly sessions: MockSessionRow[] = [];
  readonly villages: MockVillageRow[] = [];
  readonly villagePlayers: MockVillagePlayerRow[] = [];
  readonly personas: MockPersonaRow[] = [];
  readonly systemBroadcasts: Record<string, unknown>[] = [];
  readonly systemDeliveries: Record<string, unknown>[] = [];
  readonly preparedQueries: string[] = [];
  batchCalls = 0;
  failOnUpdateLastUsed = false;

  prepare(query: string): D1PreparedStatement {
    this.preparedQueries.push(query);
    return new MockD1PreparedStatement(this, query);
  }

  async batch<T = unknown>(
    statements: D1PreparedStatement[],
  ): Promise<D1Result<T>[]> {
    this.batchCalls += 1;
    const results: D1Result<T>[] = [];
    for (const stmt of statements) {
      results.push(await stmt.run<T>());
    }
    return results;
  }

  async exec(_query: string): Promise<D1ExecResult> {
    return { count: 0, duration: 0 };
  }

  withSession(): D1DatabaseSession {
    throw new Error("withSession not implemented in mock");
  }

  async dump(): Promise<ArrayBuffer> {
    return new ArrayBuffer(0);
  }

  executeFirst(
    query: string,
    bindings: unknown[],
  ): Record<string, unknown> | null {
    if (query.includes("FROM api_tokens WHERE token_hash = ?")) {
      const hash = bindings[0];
      const found = this.tokens.find((t) => t.token_hash === hash);
      if (found === undefined) {
        return null;
      }
      return {
        id: found.id,
        user_id: found.user_id,
        scope: found.scope,
        default_persona_id: found.default_persona_id,
        revoked_at: found.revoked_at,
        last_used_at: found.last_used_at,
      };
    }
    if (
      query.includes(
        "SELECT COUNT(*) AS count FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL",
      )
    ) {
      const userId = bindings[0];
      const count = this.tokens.filter(
        (t) => t.user_id === userId && t.revoked_at === null,
      ).length;
      return { count };
    }
    if (query.includes("FROM api_tokens WHERE id = ? AND user_id = ?")) {
      const [id, userId] = bindings;
      const found = this.tokens.find(
        (t) => t.id === id && t.user_id === userId,
      );
      return found !== undefined
        ? { id: found.id, revoked_at: found.revoked_at }
        : null;
    }
    if (query.includes("FROM sessions WHERE token_hash = ?")) {
      const hash = bindings[0];
      const found = this.sessions.find((s) => s.token_hash === hash);
      if (found === undefined) {
        return null;
      }
      return {
        id: found.id,
        user_id: found.user_id,
        expires_at: found.expires_at,
      };
    }
    if (query.includes("FROM users WHERE id = ?")) {
      const id = bindings[0];
      const found = this.users.find((u) => u.id === id);
      return found !== undefined ? { ...found } : null;
    }
    if (
      query.includes("SELECT default_persona_id FROM api_tokens WHERE id = ?")
    ) {
      const id = bindings[0];
      const found = this.tokens.find((t) => t.id === id);
      if (found === undefined) {
        return null;
      }
      return { default_persona_id: found.default_persona_id };
    }
    if (
      query.includes(
        "SELECT COUNT(*) AS count FROM personas WHERE owner_user_id = ?",
      )
    ) {
      const ownerUserId = bindings[0];
      const count = this.personas.filter(
        (p) => p.owner_user_id === ownerUserId,
      ).length;
      return { count };
    }
    if (query.includes("FROM personas WHERE id = ? AND owner_user_id = ?")) {
      const [id, ownerUserId] = bindings;
      const found = this.personas.find(
        (p) => p.id === id && p.owner_user_id === ownerUserId,
      );
      return found !== undefined ? { ...found } : null;
    }
    if (query.includes("SELECT owner_user_id FROM personas WHERE id = ?")) {
      const id = bindings[0];
      const found = this.personas.find((p) => p.id === id);
      return found !== undefined
        ? { owner_user_id: found.owner_user_id }
        : null;
    }
    if (query.includes("FROM device_auth_codes WHERE code_hash = ?")) {
      const hash = bindings[0];
      const found = this.deviceCodes.find((c) => c.code_hash === hash);
      return found !== undefined ? { ...found } : null;
    }
    if (query.includes("FROM device_auth_codes WHERE id = ? AND user_id = ?")) {
      const [id, userId] = bindings;
      const found = this.deviceCodes.find(
        (c) => c.id === id && c.user_id === userId,
      );
      return found !== undefined
        ? {
            id: found.id,
            consumed_at: found.consumed_at,
            revoked_at: found.revoked_at,
          }
        : null;
    }
    if (
      query.includes(
        "SELECT COUNT(*) AS count FROM device_auth_codes WHERE user_id = ? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?",
      )
    ) {
      const [userId, nowIso] = bindings;
      const count = this.deviceCodes.filter(
        (c) =>
          c.user_id === userId &&
          c.consumed_at === null &&
          c.revoked_at === null &&
          typeof nowIso === "string" &&
          c.expires_at > nowIso,
      ).length;
      return { count };
    }
    if (query.includes("FROM villages_index WHERE id = ?")) {
      const id = bindings[0];
      const found = this.villages.find((v) => v.id === id);
      if (found === undefined) {
        return null;
      }
      return { ...found };
    }
    return null;
  }

  executeAll(query: string, bindings: unknown[]): Record<string, unknown>[] {
    if (
      query.includes(
        "FROM villages_index WHERE status IN ('recruiting', 'playing')",
      )
    ) {
      return this.villages
        .filter((v) => v.status === "recruiting" || v.status === "playing")
        .map((v) => ({ id: v.id, title: v.title, status: v.status }));
    }
    if (query.includes("FROM system_broadcasts")) {
      return [...this.systemBroadcasts]
        .sort((a, b) =>
          String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")),
        )
        .slice(0, 50)
        .map((r) => ({ ...r }));
    }
    if (query.includes("FROM system_deliveries WHERE broadcast_id IN")) {
      const broadcastIdSet = new Set(bindings);
      return this.systemDeliveries
        .filter((d) => broadcastIdSet.has(d.broadcast_id))
        .sort((a, b) =>
          String(a.village_id ?? "").localeCompare(String(b.village_id ?? "")),
        )
        .map((d) => ({ ...d }));
    }
    if (query.includes("FROM system_deliveries WHERE broadcast_id = ?")) {
      const broadcastId = bindings[0];
      return this.systemDeliveries
        .filter((d) => d.broadcast_id === broadcastId)
        .map((d) => ({ ...d }));
    }
    if (query.includes("SELECT id, avatar_url FROM users WHERE id IN")) {
      const idSet = new Set(bindings);
      return this.users
        .filter((u) => idSet.has(u.id))
        .map((u) => ({ id: u.id, avatar_url: u.avatar_url }));
    }
    if (query.includes("FROM api_tokens WHERE user_id = ?")) {
      const userId = bindings[0];
      return this.tokens
        .filter((t) => t.user_id === userId)
        .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))
        .map((t) => ({
          id: t.id,
          token_prefix: t.token_prefix ?? "molf_tok_test",
          name: t.name ?? "token",
          scope: t.scope,
          default_persona_id: t.default_persona_id,
          last_used_at: t.last_used_at,
          revoked_at: t.revoked_at,
          created_at: t.created_at ?? "",
        }));
    }
    if (query.includes("FROM personas WHERE id IN")) {
      const wanted = new Set(bindings);
      return this.personas
        .filter((p) => wanted.has(p.id))
        .map((p) => ({ id: p.id, name: p.name }));
    }
    if (query.includes("FROM personas WHERE owner_user_id = ?")) {
      const ownerUserId = bindings[0];
      return this.personas
        .filter((p) => p.owner_user_id === ownerUserId)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .map((p) => ({ ...p }));
    }
    if (query.includes("FROM device_auth_codes WHERE user_id = ?")) {
      const userId = bindings[0];
      return this.deviceCodes
        .filter((c) => c.user_id === userId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, 50)
        .map((c) => ({ ...c }));
    }
    if (query.includes("FROM village_players vp JOIN villages_index")) {
      const userId = bindings[0];
      const hasStatusFilter = query.includes("vi.status IN");
      const statuses = hasStatusFilter ? bindings.slice(1, -1) : null;
      const lastBind = bindings[bindings.length - 1];
      const limit = typeof lastBind === "number" ? lastBind : 50;
      const rows: Record<string, unknown>[] = [];
      for (const vp of this.villagePlayers) {
        if (vp.user_id !== userId) {
          continue;
        }
        const village = this.villages.find((v) => v.id === vp.village_id);
        if (village === undefined) {
          continue;
        }
        if (statuses !== null && !statuses.includes(village.status)) {
          continue;
        }
        rows.push({
          id: village.id,
          title: village.title,
          status: village.status,
          player_count: village.player_count,
          max_players: village.max_players,
          created_by: village.created_by,
          r2_prefix: village.r2_prefix,
          created_at: village.created_at,
          archived_at: village.archived_at,
          player_id: vp.player_id,
          display_name: vp.display_name,
          persona_id: vp.persona_id,
          participant_kind: vp.participant_kind,
        });
      }
      return rows.slice(0, limit);
    }
    if (query.includes("FROM villages_index")) {
      if (query.includes("WHERE status IN")) {
        const last = bindings[bindings.length - 1];
        const limit = typeof last === "number" ? last : 50;
        const wanted = new Set(bindings.slice(0, -1));
        return this.villages
          .filter((v) => wanted.has(v.status))
          .slice(0, limit)
          .map((v) => ({ ...v }));
      }
      if (query.includes("WHERE status = ?")) {
        const status = bindings[0];
        const limit = typeof bindings[1] === "number" ? bindings[1] : 50;
        return this.villages
          .filter((v) => v.status === status)
          .slice(0, limit)
          .map((v) => ({ ...v }));
      }
      const limit = typeof bindings[0] === "number" ? bindings[0] : 50;
      return this.villages.slice(0, limit).map((v) => ({ ...v }));
    }
    return [];
  }

  executeRun(query: string, bindings: unknown[]): number {
    if (query.includes("INSERT INTO device_auth_codes")) {
      const [
        id,
        userId,
        codeHash,
        codeHint,
        tokenName,
        defaultPersonaId,
        expiresAt,
        createdAt,
      ] = bindings;
      if (
        typeof id === "string" &&
        typeof userId === "string" &&
        typeof codeHash === "string" &&
        typeof codeHint === "string" &&
        typeof tokenName === "string" &&
        (defaultPersonaId === null || typeof defaultPersonaId === "string") &&
        typeof expiresAt === "string" &&
        typeof createdAt === "string"
      ) {
        this.deviceCodes.push({
          id,
          user_id: userId,
          code_hash: codeHash,
          code_hint: codeHint,
          token_name: tokenName,
          default_persona_id: defaultPersonaId,
          expires_at: expiresAt,
          consumed_at: null,
          revoked_at: null,
          issued_token_id: null,
          created_at: createdAt,
        });
        return 1;
      }
      return 0;
    }

    if (
      query.includes(
        "UPDATE device_auth_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND revoked_at IS NULL",
      )
    ) {
      const [consumedAt, id] = bindings;
      const found = this.deviceCodes.find(
        (c) => c.id === id && c.consumed_at === null && c.revoked_at === null,
      );
      if (found !== undefined && typeof consumedAt === "string") {
        found.consumed_at = consumedAt;
        return 1;
      }
      return 0;
    }

    if (
      query.includes(
        "UPDATE device_auth_codes SET issued_token_id = ? WHERE id = ?",
      )
    ) {
      const [issuedTokenId, id] = bindings;
      const found = this.deviceCodes.find((c) => c.id === id);
      if (found !== undefined && typeof issuedTokenId === "string") {
        found.issued_token_id = issuedTokenId;
        return 1;
      }
      return 0;
    }

    if (
      query.includes(
        "UPDATE device_auth_codes SET revoked_at = ? WHERE id = ? AND user_id = ?",
      )
    ) {
      const [revokedAt, id, userId] = bindings;
      const found = this.deviceCodes.find(
        (c) =>
          c.id === id &&
          c.user_id === userId &&
          c.revoked_at === null &&
          c.consumed_at === null,
      );
      if (found !== undefined && typeof revokedAt === "string") {
        found.revoked_at = revokedAt;
        return 1;
      }
      return 0;
    }

    if (
      query.includes("INSERT INTO users") &&
      query.includes("ON CONFLICT(id)")
    ) {
      const [id, displayName, avatarUrl, createdAt] = bindings;
      if (
        typeof id === "string" &&
        typeof displayName === "string" &&
        (avatarUrl === null || typeof avatarUrl === "string") &&
        typeof createdAt === "string"
      ) {
        const existing = this.users.find((u) => u.id === id);
        if (existing !== undefined) {
          existing.avatar_url = avatarUrl;
        } else {
          this.users.push({
            id,
            discord_user_id: null,
            display_name: displayName,
            avatar_url: avatarUrl,
            role: "player",
            created_at: createdAt,
          });
        }
      }
      return 1;
    }

    if (query.includes("INSERT INTO users")) {
      const [id, discordUserId, displayName, avatarUrl, createdAt] = bindings;
      if (
        typeof id === "string" &&
        typeof discordUserId === "string" &&
        typeof displayName === "string" &&
        (avatarUrl === null || typeof avatarUrl === "string") &&
        typeof createdAt === "string"
      ) {
        const existing = this.users.find(
          (u) => u.discord_user_id === discordUserId || u.id === id,
        );
        if (existing !== undefined) {
          existing.display_name = displayName;
          if (query.includes("avatar_url = excluded.avatar_url")) {
            existing.avatar_url = avatarUrl;
          }
        } else {
          this.users.push({
            id,
            discord_user_id: discordUserId,
            display_name: displayName,
            avatar_url: avatarUrl,
            role: "player",
            created_at: createdAt,
          });
        }
      }
      return 1;
    }

    if (query.includes("INSERT INTO sessions")) {
      const [id, userId, tokenHash, expiresAt, createdAt] = bindings;
      if (
        typeof id === "string" &&
        typeof userId === "string" &&
        typeof tokenHash === "string" &&
        typeof expiresAt === "string" &&
        typeof createdAt === "string"
      ) {
        this.sessions.push({
          id,
          user_id: userId,
          token_hash: tokenHash,
          expires_at: expiresAt,
          created_at: createdAt,
        });
      }
      return 1;
    }

    if (query.includes("DELETE FROM sessions WHERE id = ?")) {
      const id = bindings[0];
      const idx = this.sessions.findIndex((s) => s.id === id);
      if (idx >= 0) {
        this.sessions.splice(idx, 1);
      }
      return 1;
    }
    if (query.includes("DELETE FROM sessions WHERE expires_at")) {
      const cutoff = bindings[0];
      if (typeof cutoff === "string") {
        for (let i = this.sessions.length - 1; i >= 0; i -= 1) {
          const row = this.sessions[i];
          if (row !== undefined && row.expires_at < cutoff) {
            this.sessions.splice(i, 1);
          }
        }
      }
      return 1;
    }
    if (query.includes("DELETE FROM device_auth_codes WHERE expires_at")) {
      const cutoff = bindings[0];
      if (typeof cutoff === "string") {
        for (let i = this.deviceCodes.length - 1; i >= 0; i -= 1) {
          const row = this.deviceCodes[i];
          if (row !== undefined && row.expires_at < cutoff) {
            this.deviceCodes.splice(i, 1);
          }
        }
      }
      return 1;
    }

    if (query.includes("INSERT INTO api_tokens")) {
      const [
        id,
        userId,
        tokenHash,
        tokenPrefix,
        name,
        scope,
        defaultPersonaId,
        createdAt,
      ] = bindings;
      if (
        typeof id === "string" &&
        typeof userId === "string" &&
        typeof tokenHash === "string" &&
        typeof tokenPrefix === "string" &&
        typeof name === "string" &&
        typeof scope === "string" &&
        (defaultPersonaId === null || typeof defaultPersonaId === "string") &&
        typeof createdAt === "string"
      ) {
        this.tokens.push({
          id,
          user_id: userId,
          token_hash: tokenHash,
          token_prefix: tokenPrefix,
          name,
          scope,
          default_persona_id: defaultPersonaId,
          last_used_at: null,
          revoked_at: null,
          created_at: createdAt,
        });
      }
      return 1;
    }

    if (
      query.includes(
        "UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND user_id = ?",
      )
    ) {
      const [revokedAt, id, userId] = bindings;
      const found = this.tokens.find(
        (t) => t.id === id && t.user_id === userId && t.revoked_at === null,
      );
      if (found !== undefined && typeof revokedAt === "string") {
        found.revoked_at = revokedAt;
      }
      return 1;
    }

    if (query.includes("UPDATE api_tokens SET last_used_at = ?")) {
      if (this.failOnUpdateLastUsed) {
        throw new Error("Simulated D1 update error");
      }
      const timestamp = typeof bindings[0] === "string" ? bindings[0] : null;
      const id = bindings[1];
      const found = this.tokens.find((t) => t.id === id);
      if (found !== undefined) {
        found.last_used_at = timestamp;
      }
      return 1;
    }

    if (
      query.includes(
        "UPDATE api_tokens SET default_persona_id = ? WHERE id = ?",
      )
    ) {
      const [personaId, tokenId] = bindings;
      const found = this.tokens.find((t) => t.id === tokenId);
      if (found !== undefined && typeof personaId === "string") {
        found.default_persona_id = personaId;
      }
      return 1;
    }

    if (
      query.includes(
        "UPDATE api_tokens SET default_persona_id = NULL WHERE user_id = ? AND default_persona_id = ?",
      )
    ) {
      const [userId, personaId] = bindings;
      for (const token of this.tokens) {
        if (
          token.user_id === userId &&
          token.default_persona_id === personaId
        ) {
          token.default_persona_id = null;
        }
      }
      return 1;
    }

    if (query.includes("INSERT INTO personas")) {
      const [
        id,
        ownerUserId,
        name,
        source,
        schemaVersion,
        documentJson,
        createdAt,
        updatedAt,
      ] = bindings;
      if (
        typeof id === "string" &&
        typeof ownerUserId === "string" &&
        typeof name === "string" &&
        typeof source === "string" &&
        typeof schemaVersion === "number" &&
        typeof documentJson === "string" &&
        typeof createdAt === "string" &&
        typeof updatedAt === "string"
      ) {
        const existing = this.personas.find((p) => p.id === id);
        if (existing !== undefined) {
          if (existing.owner_user_id === ownerUserId) {
            existing.name = name;
            existing.source = source;
            existing.schema_version = schemaVersion;
            existing.document_json = documentJson;
            existing.visibility = "private";
            existing.updated_at = updatedAt;
          }
        } else {
          this.personas.push({
            id,
            owner_user_id: ownerUserId,
            name,
            source,
            schema_version: schemaVersion,
            document_json: documentJson,
            visibility: "private",
            created_at: createdAt,
            updated_at: updatedAt,
          });
        }
      }
      return 1;
    }

    if (
      query.includes("DELETE FROM personas WHERE id = ? AND owner_user_id = ?")
    ) {
      const [id, ownerUserId] = bindings;
      const idx = this.personas.findIndex(
        (p) => p.id === id && p.owner_user_id === ownerUserId,
      );
      if (idx >= 0) {
        this.personas.splice(idx, 1);
      }
      return 1;
    }

    if (
      query.includes("DELETE FROM village_players") &&
      query.includes("AND player_id = ?")
    ) {
      const [villageId, playerId] = bindings;
      for (let i = this.villagePlayers.length - 1; i >= 0; i -= 1) {
        const row = this.villagePlayers[i];
        if (
          row !== undefined &&
          row.village_id === villageId &&
          row.player_id === playerId
        ) {
          this.villagePlayers.splice(i, 1);
        }
      }
      return 1;
    }
    if (query.includes("DELETE FROM village_players")) {
      const villageId = bindings[0];
      for (let i = this.villagePlayers.length - 1; i >= 0; i -= 1) {
        if (this.villagePlayers[i]?.village_id === villageId) {
          this.villagePlayers.splice(i, 1);
        }
      }
      return 1;
    }
    if (
      query.includes("INSERT INTO village_players") ||
      query.includes("INSERT OR REPLACE INTO village_players")
    ) {
      const [
        villageId,
        playerId,
        userId,
        displayName,
        personaId,
        participantKind,
      ] = bindings;
      if (
        typeof villageId === "string" &&
        typeof playerId === "string" &&
        (typeof userId === "string" || userId === null) &&
        typeof displayName === "string" &&
        (typeof personaId === "string" || personaId === null) &&
        typeof participantKind === "string"
      ) {
        const existingIdx = this.villagePlayers.findIndex(
          (row) => row.village_id === villageId && row.player_id === playerId,
        );
        const nextRow: MockVillagePlayerRow = {
          village_id: villageId,
          player_id: playerId,
          user_id: userId,
          display_name: displayName,
          persona_id: personaId,
          participant_kind: participantKind,
        };
        if (existingIdx >= 0) {
          this.villagePlayers[existingIdx] = nextRow;
        } else {
          this.villagePlayers.push(nextRow);
        }
      }
      return 1;
    }
    if (query.includes("INSERT INTO villages_index")) {
      const [id, title, status, playerCount, maxPlayers, createdBy, createdAt] =
        bindings;
      if (
        typeof id === "string" &&
        typeof title === "string" &&
        typeof status === "string" &&
        typeof playerCount === "number" &&
        typeof maxPlayers === "number" &&
        typeof createdBy === "string" &&
        typeof createdAt === "string"
      ) {
        if (!this.villages.some((v) => v.id === id)) {
          this.villages.push({
            id,
            title,
            status,
            player_count: playerCount,
            max_players: maxPlayers,
            created_by: createdBy,
            r2_prefix: null,
            created_at: createdAt,
            archived_at: null,
          });
        }
      }
      return 1;
    }

    if (
      query.includes("UPDATE villages_index SET status = ?, player_count = ?")
    ) {
      const hasMaxPlayers = query.includes("max_players");
      const [status, playerCount, maxPlayersOrId, maybeId] = bindings;
      const id = hasMaxPlayers ? maybeId : maxPlayersOrId;
      const found = this.villages.find((v) => v.id === id);
      if (
        found !== undefined &&
        typeof status === "string" &&
        typeof playerCount === "number"
      ) {
        found.status = status;
        found.player_count = playerCount;
        if (hasMaxPlayers && typeof maxPlayersOrId === "number") {
          found.max_players = maxPlayersOrId;
        }
        return 1;
      }
    }

    if (query.includes("INSERT INTO system_broadcasts")) {
      const [
        id,
        title,
        body,
        scope,
        villageId,
        expiresAt,
        createdBy,
        createdAt,
      ] = bindings;
      if (
        typeof id === "string" &&
        typeof title === "string" &&
        typeof body === "string" &&
        typeof scope === "string" &&
        (villageId === null || typeof villageId === "string") &&
        (expiresAt === null || typeof expiresAt === "string") &&
        typeof createdBy === "string" &&
        typeof createdAt === "string"
      ) {
        this.systemBroadcasts.push({
          id,
          title,
          body,
          scope,
          village_id: villageId,
          expires_at: expiresAt,
          created_by_user_id: createdBy,
          created_at: createdAt,
        });
        return 1;
      }
      return 0;
    }

    if (query.includes("INSERT INTO system_deliveries")) {
      if (query.includes("'skipped'")) {
        const [broadcastId, villageId, detail, deliveredAt] = bindings;
        if (
          typeof broadcastId === "string" &&
          typeof villageId === "string" &&
          typeof deliveredAt === "string"
        ) {
          this.systemDeliveries.push({
            broadcast_id: broadcastId,
            village_id: villageId,
            event_seq: null,
            status: "skipped",
            detail: typeof detail === "string" ? detail : null,
            delivered_at: deliveredAt,
          });
          return 1;
        }
        return 0;
      }
      const [broadcastId, villageId, seq, status, detail, deliveredAt] =
        bindings;
      if (
        typeof broadcastId === "string" &&
        typeof villageId === "string" &&
        (seq === null || typeof seq === "number") &&
        typeof status === "string" &&
        typeof deliveredAt === "string"
      ) {
        this.systemDeliveries.push({
          broadcast_id: broadcastId,
          village_id: villageId,
          event_seq: seq,
          status,
          detail: typeof detail === "string" ? detail : null,
          delivered_at: deliveredAt,
        });
        return 1;
      }
      return 0;
    }
    return 0;
  }
}

class MockR2ObjectBody implements R2ObjectBody {
  readonly key: string;
  readonly version = "v1";
  readonly size: number;
  readonly etag = "etag";
  readonly httpEtag = '"etag"';
  readonly checksums: R2Checksums = { toJSON: () => ({}) };
  readonly uploaded = new Date();
  readonly storageClass = "Standard";
  private readonly content: string;

  constructor(key: string, content: string) {
    this.key = key;
    this.content = content;
    this.size = new TextEncoder().encode(content).byteLength;
  }

  get body(): ReadableStream {
    return new ReadableStream();
  }

  get bodyUsed(): boolean {
    return false;
  }

  writeHttpMetadata(): void {}

  async arrayBuffer(): Promise<ArrayBuffer> {
    return new TextEncoder().encode(this.content).buffer;
  }

  async bytes(): Promise<Uint8Array> {
    return new TextEncoder().encode(this.content);
  }

  async text(): Promise<string> {
    return this.content;
  }

  async json<T>(): Promise<T> {
    return JSON.parse(this.content);
  }

  async blob(): Promise<Blob> {
    return new Blob([this.content]);
  }
}

class MockR2Bucket implements R2Bucket {
  readonly objects = new Map<string, string>();

  async head(key: string): Promise<R2Object | null> {
    const content = this.objects.get(key);
    return content !== undefined ? new MockR2ObjectBody(key, content) : null;
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const content = this.objects.get(key);
    return content !== undefined ? new MockR2ObjectBody(key, content) : null;
  }

  async put(
    key: string,
    value:
      | ReadableStream
      | ArrayBuffer
      | ArrayBufferView
      | string
      | null
      | Blob,
  ): Promise<R2Object> {
    const text = typeof value === "string" ? value : "";
    this.objects.set(key, text);
    return new MockR2ObjectBody(key, text);
  }

  async createMultipartUpload(): Promise<R2MultipartUpload> {
    throw new Error("not implemented");
  }

  resumeMultipartUpload(): R2MultipartUpload {
    throw new Error("not implemented");
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const key of list) {
      this.objects.delete(key);
    }
  }

  async list(): Promise<R2Objects> {
    return {
      objects: [],
      truncated: false,
      delimitedPrefixes: [],
    };
  }
}

class MockDurableObjectId implements DurableObjectId {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  toString(): string {
    return this.name;
  }

  equals(other: DurableObjectId): boolean {
    return this.name === other.toString();
  }
}

function createMockDoNamespace(
  handler: (id: string, request: Request) => Promise<Response>,
): DurableObjectNamespace {
  const ns: DurableObjectNamespace = {
    newUniqueId(): DurableObjectId {
      return new MockDurableObjectId(crypto.randomUUID());
    },
    idFromName(name: string): DurableObjectId {
      return new MockDurableObjectId(name);
    },
    idFromString(id: string): DurableObjectId {
      return new MockDurableObjectId(id);
    },
    get(id: DurableObjectId): DurableObjectStub {
      const stub: DurableObjectStub = {
        id,
        name: id.name ?? id.toString(),
        fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
          const req =
            input instanceof Request ? input : new Request(input, init);
          return handler(id.toString(), req);
        },
        connect(): Socket {
          throw new Error("connect not implemented in mock");
        },
      };
      return stub;
    },
    getByName(name: string): DurableObjectStub {
      return ns.get(ns.idFromName(name));
    },
    jurisdiction(): DurableObjectNamespace {
      return ns;
    },
  };
  return ns;
}

function createTestEnv(options?: {
  doHandler?: (id: string, request: Request) => Promise<Response>;
}): { env: Env; db: MockD1Database; r2: MockR2Bucket } {
  const db = new MockD1Database();
  const r2 = new MockR2Bucket();
  const doHandler =
    options?.doHandler ??
    (async (_id, request) => {
      const url = new URL(request.url);
      if (url.pathname === "/internal/create") {
        const body: unknown = JSON.parse(await request.text());
        const record =
          typeof body === "object" && body !== null
            ? (body as Record<string, unknown>)
            : {};
        return new Response(
          JSON.stringify({
            villageId: record.villageId,
            status: "recruiting",
            playerCount: 1,
            maxPlayers: 8,
            seq: 1,
            trustedSystemState: {},
            events: [],
          }),
          {
            status: 201,
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      if (url.pathname === "/internal/system-message") {
        const body: unknown = JSON.parse(await request.text());
        const record =
          typeof body === "object" && body !== null
            ? (body as Record<string, unknown>)
            : {};
        return new Response(
          JSON.stringify({ ok: true, seq: 99, villageId: _id, echo: record }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

  const env: Env = {
    VILLAGE_DO: createMockDoNamespace(doHandler),
    DB: db,
    ARCHIVES: r2,
  };
  return { env, db, r2 };
}

async function seedValidToken(
  db: MockD1Database,
  rawToken: string,
  overrides?: Partial<MockTokenRecord>,
): Promise<void> {
  const tokenHash = await hashToken(rawToken);
  db.tokens.push({
    id: overrides?.id ?? "tok_01",
    user_id: overrides?.user_id ?? "user_01",
    token_hash: tokenHash,
    scope: overrides?.scope ?? REQUIRED_TOKEN_SCOPE,
    default_persona_id: overrides?.default_persona_id ?? null,
    revoked_at: overrides?.revoked_at ?? null,
    last_used_at: overrides?.last_used_at ?? null,
  });
}

describe("auth.ts", () => {
  it("computes 64-character lowercase SHA-256 hex digest", async () => {
    const hash = await hashToken("molf_tok_test_secret");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    const hashAgain = await hashToken("molf_tok_test_secret");
    expect(hashAgain).toBe(hash);
  });

  it("extracts Bearer tokens and flags malformed headers", () => {
    expect(extractBearerToken(null)).toEqual({ kind: "none" });
    expect(extractBearerToken("Bearer molf_tok_abc123")).toEqual({
      kind: "token",
      token: "molf_tok_abc123",
    });
    expect(extractBearerToken("")).toEqual({ kind: "malformed" });
    expect(extractBearerToken("Bearer ")).toEqual({ kind: "malformed" });
    expect(extractBearerToken("Bearer    ")).toEqual({ kind: "malformed" });
    expect(extractBearerToken("Basic abc")).toEqual({ kind: "malformed" });
    expect(extractBearerToken("Bearer tok1 tok2")).toEqual({
      kind: "malformed",
    });
  });

  it("authenticates anonymous, valid, revoked, wrong-scope, and invalid-prefix requests", async () => {
    const db = new MockD1Database();
    const validRaw = `${TOKEN_PREFIX}valid_001`;
    const revokedRaw = `${TOKEN_PREFIX}revoked_001`;
    const wrongScopeRaw = `${TOKEN_PREFIX}scope_001`;

    await seedValidToken(db, validRaw, { id: "tok_valid", user_id: "u_alice" });
    await seedValidToken(db, revokedRaw, {
      id: "tok_revoked",
      user_id: "u_bob",
      revoked_at: "2026-12-01T00:00:00.000Z",
    });
    await seedValidToken(db, wrongScopeRaw, {
      id: "tok_scope",
      user_id: "u_carol",
      scope: "read:only",
    });

    const anon = await authenticateRequest(
      new Request("https://example.com/villages"),
      db,
    );
    expect(anon).toEqual({
      kind: "anonymous",
      viewer: { kind: "unauthenticated" },
    });

    const badPrefix = await authenticateRequest(
      new Request("https://example.com/villages", {
        headers: { Authorization: "Bearer wrong_prefix_123" },
      }),
      db,
    );
    expect(badPrefix.kind).toBe("unauthorized");

    const unknownToken = await authenticateRequest(
      new Request("https://example.com/villages", {
        headers: { Authorization: `Bearer ${TOKEN_PREFIX}missing` },
      }),
      db,
    );
    expect(unknownToken.kind).toBe("unauthorized");

    const revoked = await authenticateRequest(
      new Request("https://example.com/villages", {
        headers: { Authorization: `Bearer ${revokedRaw}` },
      }),
      db,
    );
    expect(revoked.kind).toBe("unauthorized");

    const wrongScope = await authenticateRequest(
      new Request("https://example.com/villages", {
        headers: { Authorization: `Bearer ${wrongScopeRaw}` },
      }),
      db,
    );
    expect(wrongScope.kind).toBe("unauthorized");

    const ok = await authenticateRequest(
      new Request("https://example.com/villages", {
        headers: { Authorization: `Bearer ${validRaw}` },
      }),
      db,
    );
    expect(ok).toEqual({
      kind: "authenticated",
      principal: {
        userId: "u_alice",
        authMethod: "api_token",
        tokenId: "tok_valid",
        defaultPersonaId: null,
      },
      viewer: { kind: "user", userId: "u_alice" },
    });
    expect(
      db.tokens.find((t) => t.id === "tok_valid")?.last_used_at,
    ).not.toBeNull();

    db.failOnUpdateLastUsed = true;
    const tokRecord = db.tokens.find((t) => t.id === "tok_valid");
    if (tokRecord !== undefined) {
      tokRecord.last_used_at = null;
    }
    const stillOk = await authenticateRequest(
      new Request("https://example.com/villages", {
        headers: { Authorization: `Bearer ${validRaw}` },
      }),
      db,
    );
    expect(stillOk.kind).toBe("authenticated");
  });
});

describe("validation.ts", () => {
  const validComposition = {
    villager: 4,
    werewolf: 2,
    madman: 0,
    seer: 1,
    medium: 1,
    bodyguard: 0,
  };

  it("validates create village payloads including fast test durations", () => {
    const valid = parseCreateVillageBody({
      name: "  Test Village ",
      roleComposition: validComposition,
      dayDurationMs: 50,
      voteDurationMs: 50,
      nightDurationMs: 50,
      epilogueDurationMs: 100,
      openVote: false,
      clientActionId: "act_01",
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.value.name).toBe("Test Village");
      expect(valid.value.epilogueDurationMs).toBe(100);
      expect(valid.value.openVote).toBe(false);
    }

    expect(
      parseCreateVillageBody({
        name: "",
        roleComposition: validComposition,
        clientActionId: "act_01",
      }).ok,
    ).toBe(false);

    expect(
      parseCreateVillageBody({
        name: "No Wolf",
        roleComposition: { ...validComposition, werewolf: 0 },
        clientActionId: "act_01",
      }).ok,
    ).toBe(false);

    expect(
      parseCreateVillageBody({
        name: "Too Small",
        roleComposition: {
          villager: 1,
          werewolf: 2,
          madman: 0,
          seer: 0,
          medium: 0,
          bodyguard: 0,
        },
        clientActionId: "act_01",
      }).ok,
    ).toBe(false);

    expect(
      parseCreateVillageBody({
        name: "Bad Timing",
        roleComposition: validComposition,
        epilogueDurationMs: 0,
        clientActionId: "act_01",
      }).ok,
    ).toBe(false);
  });

  it("validates join, leave, start, speech, vote, and night-action payloads", () => {
    const joinOk = parseJoinVillageBody({
      displayName: "Alice",
      clientActionId: "act_j1",
    });
    expect(joinOk.ok).toBe(true);
    if (joinOk.ok) {
      expect(joinOk.value.participantKind).toBe("human");
    }
    const joinAi = parseJoinVillageBody({
      displayName: "Muse",
      participantKind: "ai_agent",
      clientActionId: "act_j1_ai",
    });
    expect(joinAi.ok).toBe(true);
    if (joinAi.ok) {
      expect(joinAi.value.participantKind).toBe("ai_agent");
    }
    const joinBot = parseJoinVillageBody({
      displayName: "ScriptBot",
      participantKind: "bot",
      clientActionId: "act_j1_bot",
    });
    expect(joinBot.ok).toBe(true);
    if (joinBot.ok) {
      expect(joinBot.value.participantKind).toBe("bot");
    }
    expect(
      parseJoinVillageBody({
        displayName: "FakeNpc",
        participantKind: "npc",
        clientActionId: "act_j1_npc",
      }).ok,
    ).toBe(false);
    expect(
      parseJoinVillageBody({
        displayName: "Alice",
        hopeRole: "ninja",
        clientActionId: "act_j2",
      }).ok,
    ).toBe(false);

    expect(parseLeaveBody({ clientActionId: "act_l1" }).ok).toBe(true);
    expect(parseLeaveBody({}).ok).toBe(false);

    expect(parseStartBody({ clientActionId: "act_s1" }).ok).toBe(true);
    expect(parseStartBody(null).ok).toBe(false);

    expect(
      parseSpeechBody({
        channel: "public",
        content: "Hello",
        replyToSeq: 2,
        clientActionId: "act_sp1",
      }).ok,
    ).toBe(true);
    expect(
      parseSpeechBody({
        channel: "invalid",
        content: "Hello",
        clientActionId: "act_sp2",
      }).ok,
    ).toBe(false);
    expect(
      parseSpeechBody({
        channel: "public",
        content: "   ",
        clientActionId: "act_sp3",
      }).ok,
    ).toBe(false);

    expect(
      parseVoteBody({ targetPlayerId: "p_02", clientActionId: "act_v1" }).ok,
    ).toBe(true);
    expect(
      parseVoteBody({ targetPlayerId: "", clientActionId: "act_v2" }).ok,
    ).toBe(false);

    expect(
      parseNightActionBody({
        actionKind: "fortune",
        targetPlayerId: "p_03",
        clientActionId: "act_n1",
      }).ok,
    ).toBe(true);
    expect(
      parseNightActionBody({
        actionKind: "steal",
        targetPlayerId: "p_03",
        clientActionId: "act_n2",
      }).ok,
    ).toBe(false);
  });

  it("validates query parameters and maps error codes to HTTP status", () => {
    expect(parseAfterSeqQuery(null)).toEqual({ ok: true, value: 0 });
    expect(parseAfterSeqQuery("12")).toEqual({ ok: true, value: 12 });
    expect(parseAfterSeqQuery("-1").ok).toBe(false);
    expect(parseAfterSeqQuery("abc").ok).toBe(false);

    expect(parseEventsLimitQuery(null)).toEqual({ ok: true, value: 50 });
    expect(parseEventsLimitQuery("10")).toEqual({ ok: true, value: 10 });
    expect(parseEventsLimitQuery("200")).toEqual({ ok: true, value: 200 });
    expect(parseEventsLimitQuery("999")).toEqual({ ok: true, value: 500 });
    expect(parseEventsLimitQuery("0").ok).toBe(false);

    expect(parseVillageStatusListQuery(null)).toEqual({
      ok: true,
      value: null,
    });
    expect(parseVillageStatusListQuery("playing")).toEqual({
      ok: true,
      value: ["playing"],
    });
    expect(
      parseVillageStatusListQuery("recruiting, playing ,epilogue,playing"),
    ).toEqual({ ok: true, value: ["recruiting", "playing", "epilogue"] });
    expect(parseVillageStatusListQuery("playing,bogus").ok).toBe(false);

    const settingsEnvelope = parseGameEventEnvelope({
      seq: 2,
      villageId: "v_test_01",
      occurredAt: "2026-12-10T00:00:00.000Z",
      phase: "recruiting",
      dayNumber: 0,
      visibility: { kind: "public" },
      payload: {
        kind: "village_settings_updated",
        dayDurationMs: 240000,
        voteDurationMs: 30000,
        nightDurationMs: 45000,
        openVote: false,
        roleComposition: {
          villager: 3,
          werewolf: 2,
          madman: 0,
          seer: 1,
          medium: 1,
          bodyguard: 1,
        },
      },
    });
    expect(settingsEnvelope?.payload.kind).toBe("village_settings_updated");

    expect(errorCodeToHttpStatus("UNAUTHORIZED")).toBe(401);
    expect(errorCodeToHttpStatus("FORBIDDEN_ROLE")).toBe(403);
    expect(errorCodeToHttpStatus("FORBIDDEN_PHASE")).toBe(403);
    expect(errorCodeToHttpStatus("RATE_LIMITED")).toBe(429);
    expect(errorCodeToHttpStatus("INVALID_TARGET")).toBe(400);
    expect(errorCodeToHttpStatus("VALIDATION_ERROR")).toBe(400);
    expect(errorCodeToHttpStatus("CONFLICT_ACTION")).toBe(409);
    expect(errorCodeToHttpStatus("VILLAGE_FULL")).toBe(409);
    expect(errorCodeToHttpStatus("ALREADY_STARTED")).toBe(409);
    expect(errorCodeToHttpStatus("VILLAGE_ENDED")).toBe(409);
    expect(errorCodeToHttpStatus("NOT_FOUND")).toBe(404);
  });
});

describe("app.ts", () => {
  it("returns ok on GET /health", async () => {
    const { env } = createTestEnv();
    const res = await app.fetch(new Request("https://api.test/health"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      service: "molf-api",
      apiVersion: MOLF_API_VERSION,
    });
  });

  it("rejects unauthenticated writes with 401 and no WWW-Authenticate header", async () => {
    const { env } = createTestEnv();
    const writeEndpoints = [
      "/villages",
      "/villages/v_01/join",
      "/villages/v_01/leave",
      "/villages/v_01/start",
      "/villages/v_01/speeches",
      "/villages/v_01/votes",
      "/villages/v_01/night-actions",
      "/villages/v_01/archive",
    ];
    for (const path of writeEndpoints) {
      const res = await app.fetch(
        new Request(`https://api.test${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }),
        env,
      );
      expect(res.status).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toBeNull();
    }
  });

  it("rejects invalid bearer tokens with 401 on read and write routes", async () => {
    const { env } = createTestEnv();
    const readRes = await app.fetch(
      new Request("https://api.test/villages", {
        headers: { Authorization: "Bearer bad_token" },
      }),
      env,
    );
    expect(readRes.status).toBe(401);
    expect(readRes.headers.get("WWW-Authenticate")).toBeNull();

    const writeRes = await app.fetch(
      new Request("https://api.test/villages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${TOKEN_PREFIX}unknown`,
          "Content-Type": "application/json",
        },
        body: "{}",
      }),
      env,
    );
    expect(writeRes.status).toBe(401);
    expect(writeRes.headers.get("WWW-Authenticate")).toBeNull();
  });

  it("returns 400 on validation errors for authenticated requests and bad queries", async () => {
    const { env, db } = createTestEnv();
    const rawToken = `${TOKEN_PREFIX}writer_01`;
    await seedValidToken(db, rawToken, { user_id: "u_writer" });

    const invalidJson = await app.fetch(
      new Request("https://api.test/villages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawToken}`,
          "Content-Type": "application/json",
        },
        body: "{not json",
      }),
      env,
    );
    expect(invalidJson.status).toBe(400);

    const invalidCreate = await app.fetch(
      new Request("https://api.test/villages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: "",
          roleComposition: {
            villager: 4,
            werewolf: 2,
            madman: 0,
            seer: 1,
            medium: 1,
            bodyguard: 0,
          },
          clientActionId: "act_bad",
        }),
      }),
      env,
    );
    expect(invalidCreate.status).toBe(400);

    const invalidQuery = await app.fetch(
      new Request("https://api.test/villages/v_01/events?afterSeq=-5"),
      env,
    );
    expect(invalidQuery.status).toBe(400);
  });

  it("lists villages filtered by comma-separated statuses, excluding archived and abandoned", async () => {
    const { env, db } = createTestEnv();
    const mk = (id: string, status: string, createdAt: string) => ({
      id,
      title: id,
      status,
      player_count: 3,
      max_players: 8,
      created_by: "u_writer",
      r2_prefix: null,
      created_at: createdAt,
      archived_at: null,
    });
    db.villages.push(
      mk("v_recruiting", "recruiting", "2026-12-01T00:00:00.000Z"),
      mk("v_playing", "playing", "2026-12-02T00:00:00.000Z"),
      mk("v_epilogue", "epilogue", "2026-12-03T00:00:00.000Z"),
      mk("v_archived", "archived", "2026-12-04T00:00:00.000Z"),
      mk("v_abandoned", "abandoned", "2026-12-05T00:00:00.000Z"),
    );

    const res = await app.fetch(
      new Request(
        "https://api.test/villages?status=recruiting,playing,epilogue",
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { villages: { id: string }[] };
    expect(body.villages.map((v) => v.id).sort()).toEqual([
      "v_epilogue",
      "v_playing",
      "v_recruiting",
    ]);

    const bad = await app.fetch(
      new Request("https://api.test/villages?status=playing,bogus"),
      env,
    );
    expect(bad.status).toBe(400);
  });

  it("lists only the authenticated user's joined villages for participant=me", async () => {
    const { env, db } = createTestEnv();
    const rawToken = `${TOKEN_PREFIX}joined_lister`;
    await seedValidToken(db, rawToken, { user_id: "u_joined_lister" });
    const mkVillage = (id: string, status: string) => ({
      id,
      title: id,
      status,
      player_count: 3,
      max_players: 8,
      created_by: "u_joined_lister",
      r2_prefix: null,
      created_at: "2026-12-01T00:00:00.000Z",
      archived_at: null,
    });
    db.villages.push(
      mkVillage("v_joined_recruiting", "recruiting"),
      mkVillage("v_joined_playing", "playing"),
      mkVillage("v_joined_epilogue", "epilogue"),
      mkVillage("v_not_joined", "recruiting"),
    );
    db.villagePlayers.push(
      {
        village_id: "v_joined_recruiting",
        player_id: "p_01",
        user_id: "u_joined_lister",
        display_name: "参加者A",
        persona_id: "log-euro-01",
        participant_kind: "ai_agent",
      },
      {
        village_id: "v_joined_playing",
        player_id: "p_02",
        user_id: "u_joined_lister",
        display_name: "参加者A",
        persona_id: null,
        participant_kind: "human",
      },
      {
        village_id: "v_joined_epilogue",
        player_id: "p_03",
        user_id: "u_joined_lister",
        display_name: "参加者A",
        persona_id: "vanilla-standard-01",
        participant_kind: "ai_agent",
      },
      {
        village_id: "v_not_joined",
        player_id: "p_01",
        user_id: "u_someone_else",
        display_name: "他人",
        persona_id: null,
        participant_kind: "human",
      },
    );

    const res = await app.fetch(
      new Request(
        "https://api.test/villages?participant=me&status=recruiting,playing",
        { headers: { Authorization: `Bearer ${rawToken}` } },
      ),
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      villages: {
        id: string;
        playerId?: string;
        playerDisplayName?: string;
        personaId?: string | null;
        participantKind?: string | null;
      }[];
    };
    expect(body.villages.map((v) => v.id).sort()).toEqual([
      "v_joined_playing",
      "v_joined_recruiting",
    ]);
    const recruiting = body.villages.find(
      (v) => v.id === "v_joined_recruiting",
    );
    expect(recruiting?.playerId).toBe("p_01");
    expect(recruiting?.playerDisplayName).toBe("参加者A");
    expect(recruiting?.personaId).toBe("log-euro-01");
    expect(recruiting?.participantKind).toBe("ai_agent");

    const anonymous = await app.fetch(
      new Request("https://api.test/villages?participant=me"),
      env,
    );
    expect(anonymous.status).toBe(401);

    const invalid = await app.fetch(
      new Request("https://api.test/villages?participant=you", {
        headers: { Authorization: `Bearer ${rawToken}` },
      }),
      env,
    );
    expect(invalid.status).toBe(400);
  });

  it("creates a village and serves archived replay from R2 while blocking non-archived archive endpoint", async () => {
    const { env, db, r2 } = createTestEnv();
    const rawToken = `${TOKEN_PREFIX}creator_01`;
    await seedValidToken(db, rawToken, { user_id: "u_creator" });

    const createRes = await app.fetch(
      new Request("https://api.test/villages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          villageId: "v_active",
          name: "Active Village",
          roleComposition: {
            villager: 4,
            werewolf: 2,
            madman: 0,
            seer: 1,
            medium: 1,
            bodyguard: 0,
          },
          epilogueDurationMs: 100,
          clientActionId: "act_create",
        }),
      }),
      env,
    );
    expect(createRes.status).toBe(201);
    expect(db.villages.length).toBe(1);

    const nonArchivedArchiveRes = await app.fetch(
      new Request("https://api.test/villages/v_active/archive"),
      env,
    );
    expect(nonArchivedArchiveRes.status).toBe(409);

    const doneVillageId = parseVillageId("v_done");
    const creatorUserId = parseUserId("u_creator");
    if (doneVillageId === null || creatorUserId === null) {
      throw new Error("Invalid test identifiers");
    }

    const archivedSummary: ArchiveSummary = {
      villageId: doneVillageId,
      creatorUserId,
      config: {
        name: "Done Village",
        roleComposition: {
          villager: 4,
          werewolf: 2,
          madman: 0,
          seer: 1,
          medium: 1,
          bodyguard: 0,
        },
        openVote: true,
        dummyDisplayName: "Dummy",
        dayDurationMs: 1000,
        voteDurationMs: 1000,
        nightDurationMs: 1000,
        speechCooldownMs: 0,
        maxSpeechLength: 300,
        maxDailySpeeches: 30,
      },
      status: "archived",
      phase: "epilogue",
      dayNumber: 2,
      winner: "villager",
      winReason: "All werewolves eliminated",
      players: [],
      dailyHistory: [],
      eventCount: 1,
      lastSeq: 1,
      createdAt: "2026-12-06T00:00:00.000Z",
      startedAt: null,
      endedAt: "2026-12-06T00:05:00.000Z",
      archivedAt: "2026-12-06T00:06:00.000Z",
    };

    const eventLine = JSON.stringify({
      seq: 1,
      villageId: "v_done",
      occurredAt: "2026-12-06T00:00:00.000Z",
      phase: "recruiting",
      dayNumber: 0,
      visibility: { kind: "public" },
      payload: {
        kind: "village_created",
        name: "Done Village",
        creatorUserId: "u_creator",
        maxPlayers: 8,
        roleComposition: archivedSummary.config.roleComposition,
      },
    });

    await r2.put(
      "archives/v_done/summary.json",
      JSON.stringify(archivedSummary),
    );
    await r2.put("archives/v_done/events.jsonl", `${eventLine}\n`);
    db.villages.push({
      id: "v_done",
      title: "Done Village",
      status: "archived",
      player_count: 8,
      max_players: 8,
      created_by: "u_creator",
      r2_prefix: "archives/v_done",
      created_at: "2026-12-06T00:00:00.000Z",
      archived_at: "2026-12-06T00:06:00.000Z",
    });

    const archiveRes = await app.fetch(
      new Request("https://api.test/villages/v_done/archive"),
      env,
    );
    expect(archiveRes.status).toBe(200);
    const archiveJson = (await archiveRes.json()) as {
      summary: ArchiveSummary;
      events: unknown[];
    };
    expect(archiveJson.summary.villageId).toBe("v_done");
    expect(archiveJson.events).toHaveLength(1);

    const snapshotRes = await app.fetch(
      new Request("https://api.test/villages/v_done/snapshot"),
      env,
    );
    expect(snapshotRes.status).toBe(200);
    const snapshotJson = (await snapshotRes.json()) as {
      latestSeq: number;
      events: unknown[];
    };
    expect(snapshotJson.latestSeq).toBe(1);
    expect(snapshotJson.events).toHaveLength(1);
  });

  it("serves abandoned villages stored in R2 without calling DO and handles POST archive idempotently", async () => {
    const doCalls: { id: string; pathname: string }[] = [];
    const {
      env: baseEnv,
      db,
      r2,
    } = createTestEnv({
      doHandler: async (id, request) => {
        doCalls.push({ id, pathname: new URL(request.url).pathname });
        return new Response(
          JSON.stringify({ ok: true, status: "abandoned", r2Prefix: null }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });
    const env: Env = {
      ...baseEnv,
      ARCHIVE_ADMIN_DISCORD_USER_ID: "999000111222",
    };
    db.users.push({
      id: "u_r2_admin",
      discord_user_id: "999000111222",
      display_name: "R2 Admin",
      avatar_url: null,
      role: "player",
      created_at: "2026-01-01T00:00:00.000Z",
    });
    const adminToken = "molf_tok_r2_admin";
    await seedValidToken(db, adminToken, { user_id: "u_r2_admin" });

    const abandonedId = parseVillageId("v_abandoned_r2");
    const creatorId = parseUserId("u_r2_admin");
    if (abandonedId === null || creatorId === null) {
      throw new Error("Invalid test identifiers");
    }
    const abandonedSummary: ArchiveSummary = {
      villageId: abandonedId,
      creatorUserId: creatorId,
      config: {
        name: "Abandoned R2 Village",
        roleComposition: {
          villager: 4,
          werewolf: 2,
          madman: 0,
          seer: 1,
          medium: 1,
          bodyguard: 0,
        },
        openVote: true,
        dummyDisplayName: "Dummy",
        dayDurationMs: 1000,
        voteDurationMs: 1000,
        nightDurationMs: 1000,
        speechCooldownMs: 0,
        maxSpeechLength: 300,
        maxDailySpeeches: 30,
      },
      status: "abandoned",
      phase: "recruiting",
      dayNumber: 0,
      winner: null,
      winReason: null,
      players: [],
      dailyHistory: [],
      eventCount: 1,
      lastSeq: 1,
      createdAt: "2026-12-06T00:00:00.000Z",
      startedAt: null,
      endedAt: null,
      archivedAt: "2026-12-06T00:01:00.000Z",
    };
    const eventLine = JSON.stringify({
      seq: 1,
      villageId: "v_abandoned_r2",
      occurredAt: "2026-12-06T00:00:00.000Z",
      phase: "recruiting",
      dayNumber: 0,
      visibility: { kind: "public" },
      payload: {
        kind: "village_created",
        name: "Abandoned R2 Village",
        creatorUserId: "u_r2_admin",
        maxPlayers: 8,
        roleComposition: abandonedSummary.config.roleComposition,
      },
    });
    await r2.put(
      "archives/v_abandoned_r2/summary.json",
      JSON.stringify(abandonedSummary),
    );
    await r2.put("archives/v_abandoned_r2/events.jsonl", `${eventLine}\n`);
    db.villages.push({
      id: "v_abandoned_r2",
      title: "Abandoned R2 Village",
      status: "abandoned",
      player_count: 1,
      max_players: 8,
      created_by: "u_r2_admin",
      r2_prefix: "archives/v_abandoned_r2",
      created_at: "2026-12-06T00:00:00.000Z",
      archived_at: "2026-12-06T00:01:00.000Z",
    });

    const snapRes = await app.fetch(
      new Request("https://api.test/villages/v_abandoned_r2/snapshot"),
      env,
    );
    expect(snapRes.status).toBe(200);
    const snapJson = (await snapRes.json()) as {
      latestSeq: number;
      events: unknown[];
      trustedSystemState: { status: string };
    };
    expect(snapJson.latestSeq).toBe(1);
    expect(snapJson.events).toHaveLength(1);
    expect(snapJson.trustedSystemState.status).toBe("abandoned");

    const eventsRes = await app.fetch(
      new Request("https://api.test/villages/v_abandoned_r2/events"),
      env,
    );
    expect(eventsRes.status).toBe(200);

    const archiveGetRes = await app.fetch(
      new Request("https://api.test/villages/v_abandoned_r2/archive"),
      env,
    );
    expect(archiveGetRes.status).toBe(409);

    const archivePostRes = await app.fetch(
      new Request("https://api.test/villages/v_abandoned_r2/archive", {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env,
    );
    expect(archivePostRes.status).toBe(200);
    expect(await archivePostRes.json()).toEqual({
      ok: true,
      status: "abandoned",
      r2Prefix: "archives/v_abandoned_r2",
    });
    expect(doCalls).toHaveLength(0);

    db.villages.push({
      id: "v_pre_r2",
      title: "Pre-R2 Abandoned Village",
      status: "abandoned",
      player_count: 1,
      max_players: 8,
      created_by: "u_r2_admin",
      r2_prefix: null,
      created_at: "2026-12-06T00:00:00.000Z",
      archived_at: "2026-12-06T00:01:00.000Z",
    });
    const migrateRes = await app.fetch(
      new Request("https://api.test/villages/v_pre_r2/archive", {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env,
    );
    expect(migrateRes.status).toBe(200);
    expect(doCalls).toEqual([
      { id: "v_pre_r2", pathname: "/internal/archive" },
    ]);
  });

  it("restricts POST archive to the configured admin Discord user", async () => {
    const { env: baseEnv, db } = createTestEnv();
    const env: Env = {
      ...baseEnv,
      ARCHIVE_ADMIN_DISCORD_USER_ID: "999000111222",
    };
    db.users.push({
      id: "u_archive_admin",
      discord_user_id: "999000111222",
      display_name: "Archive Admin",
      avatar_url: null,
      role: "player",
      created_at: "2026-01-01T00:00:00.000Z",
    });
    const adminToken = "molf_tok_archive_admin";
    const otherToken = "molf_tok_archive_other";
    await seedValidToken(db, adminToken, { user_id: "u_archive_admin" });
    await seedValidToken(db, otherToken, { user_id: "u_archive_other" });

    const created = await app.fetch(
      new Request("https://api.test/villages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          villageId: "v_archive_authz",
          name: "Archive Authz Village",
          roleComposition: {
            villager: 4,
            werewolf: 1,
            madman: 1,
            seer: 1,
            medium: 0,
            bodyguard: 1,
          },
          epilogueDurationMs: 100,
          clientActionId: "act_archive_authz_create",
        }),
      }),
      env,
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { villageId: string };

    const denied = await app.fetch(
      new Request(
        `https://api.test/villages/${createdBody.villageId}/archive`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${otherToken}` },
        },
      ),
      env,
    );
    expect(denied.status).toBe(403);

    const allowed = await app.fetch(
      new Request(
        `https://api.test/villages/${createdBody.villageId}/archive`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      ),
      env,
    );
    expect(allowed.status).toBe(200);
  });

  it("broadcasts system messages only for admins, with preview, audit, and scope checks", async () => {
    const doCalls: { id: string; body: unknown }[] = [];
    const { env: baseEnv, db } = createTestEnv({
      doHandler: async (id, request) => {
        const url = new URL(request.url);
        if (url.pathname === "/internal/system-message") {
          const body: unknown = JSON.parse(await request.text());
          doCalls.push({ id, body });
          return new Response(JSON.stringify({ ok: true, seq: 99 }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    const env: Env = {
      ...baseEnv,
      ARCHIVE_ADMIN_DISCORD_USER_ID: "999000111222",
    };
    db.users.push({
      id: "u_sys_admin",
      discord_user_id: "999000111222",
      display_name: "Admin",
      avatar_url: null,
      role: "player",
      created_at: "2026-01-01T00:00:00.000Z",
    });
    const adminToken = "molf_tok_sys_admin";
    const userToken = "molf_tok_sys_user";
    await seedValidToken(db, adminToken, { user_id: "u_sys_admin" });
    await seedValidToken(db, userToken, { user_id: "u_sys_user" });
    const mk = (id: string, status: string) => ({
      id,
      title: id,
      status,
      player_count: 3,
      max_players: 8,
      created_by: "u_sys_admin",
      r2_prefix: null,
      created_at: "2026-12-01T00:00:00.000Z",
      archived_at: null,
    });
    db.villages.push(
      mk("v_sys_recruiting", "recruiting"),
      mk("v_sys_playing", "playing"),
      mk("v_sys_epilogue", "epilogue"),
      mk("v_sys_archived", "archived"),
    );
    const payload = {
      scope: "all",
      title: "ランナー更新のお願い（参加中の方へ）",
      body: "git pull して pnpm install し、ランナーを再起動してください。",
    };
    const post = (
      path: string,
      token?: string,
      body: unknown = payload,
    ): ReturnType<typeof app.fetch> =>
      app.fetch(
        new Request(`https://api.test${path}`, {
          method: "POST",
          headers: {
            ...(token !== undefined
              ? { Authorization: `Bearer ${token}` }
              : {}),
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        }),
        env,
      );

    expect((await post("/admin/system-messages")).status).toBe(401);
    expect((await post("/admin/system-messages", userToken)).status).toBe(403);
    expect(
      (await post("/admin/system-messages/preview", userToken)).status,
    ).toBe(403);

    const preview = await post("/admin/system-messages/preview", adminToken);
    expect(preview.status).toBe(200);
    const previewBody = (await preview.json()) as {
      recipientCount: number;
      recipients: { villageId: string; status: string }[];
    };
    expect(previewBody.recipientCount).toBe(2);
    expect(previewBody.recipients.map((r) => r.villageId).sort()).toEqual([
      "v_sys_playing",
      "v_sys_recruiting",
    ]);

    const expired = await post("/admin/system-messages", adminToken, {
      ...payload,
      expiresAt: "2020-01-01T00:00:00.000Z",
    });
    expect(expired.status).toBe(400);

    const created = await post("/admin/system-messages", adminToken);
    expect(created.status).toBe(200);
    const createdBody = (await created.json()) as {
      broadcastId: string;
      deliveredCount: number;
      deliveries: { villageId: string; status: string; seq: number | null }[];
    };
    expect(createdBody.deliveredCount).toBe(2);
    expect(doCalls.map((c) => c.id).sort()).toEqual([
      "v_sys_playing",
      "v_sys_recruiting",
    ]);
    const firstCallBody = doCalls[0]?.body as {
      messageId?: unknown;
      title?: unknown;
    };
    expect(firstCallBody.messageId).toBe(createdBody.broadcastId);
    expect(firstCallBody.title).toContain("ランナー更新のお願い");
    expect(db.systemBroadcasts).toHaveLength(1);
    expect(
      db.systemDeliveries.filter((d) => d.status === "delivered"),
    ).toHaveLength(2);

    const epiRes = await post("/admin/system-messages", adminToken, {
      scope: "village",
      villageId: "v_sys_epilogue",
      title: "t",
      body: "b",
    });
    expect(epiRes.status).toBe(200);
    const epiBody = (await epiRes.json()) as { deliveredCount: number };
    expect(epiBody.deliveredCount).toBe(1);

    const archRes = await post("/admin/system-messages", adminToken, {
      scope: "village",
      villageId: "v_sys_archived",
      title: "t",
      body: "b",
    });
    expect(archRes.status).toBe(200);
    const archBody = (await archRes.json()) as {
      deliveredCount: number;
      skippedCount: number;
    };
    expect(archBody.deliveredCount).toBe(0);
    expect(archBody.skippedCount).toBe(1);
    expect(doCalls).toHaveLength(3);

    const list = await app.fetch(
      new Request("https://api.test/admin/system-messages", {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env,
    );
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as {
      broadcasts: { id: string; deliveries: unknown[] }[];
    };
    expect(listBody.broadcasts).toHaveLength(3);
    const firstBroadcast = listBody.broadcasts.find(
      (b) => b.id === createdBody.broadcastId,
    );
    expect(firstBroadcast?.deliveries).toHaveLength(2);
  });

  it("lets an admin start a full village they did not create or join", async () => {
    const commands: Record<string, unknown>[] = [];
    const { env: baseEnv, db } = createTestEnv({
      doHandler: async (_id, request) => {
        const url = new URL(request.url);
        if (url.pathname === "/internal/command") {
          const body = JSON.parse(await request.text()) as {
            command: Record<string, unknown> & {
              actor?: { userId?: unknown };
            };
          };
          commands.push(body.command);
          if (
            body.command.actor?.userId !== "u_start_creator" &&
            body.command.startedByAdmin !== true
          ) {
            return new Response(
              JSON.stringify({
                code: "FORBIDDEN_ROLE",
                message: "Only the village creator can start the game",
                retryable: false,
              }),
              { status: 403, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({
              deduplicated: false,
              status: "playing",
              phase: "night",
              dayNumber: 1,
              phaseEndsAt: "2026-12-10T10:00:00.000Z",
              playerCount: 4,
              emittedEvents: [
                {
                  seq: 2,
                  villageId: "v_start_admin_01",
                  payload: { kind: "game_started" },
                },
              ],
              trustedSystemState: {
                villageId: "v_start_admin_01",
                status: "playing",
                phase: "night",
                dayNumber: 1,
                phaseEndsAt: "2026-12-10T10:00:00.000Z",
                creatorUserId: "u_start_creator",
                you: {
                  playerId: null,
                  alive: null,
                  role: null,
                  wolfMateIds: [],
                },
                players: [],
                config: {
                  roleComposition: {
                    villager: 2,
                    werewolf: 1,
                    madman: 0,
                    seer: 0,
                    medium: 0,
                    bodyguard: 0,
                  },
                  dayDurationMs: 300000,
                  voteDurationMs: 60000,
                  nightDurationMs: 60000,
                  openVote: true,
                },
                dailyHistory: [],
                privateAbilityHistory: [],
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    const env: Env = {
      ...baseEnv,
      ARCHIVE_ADMIN_DISCORD_USER_ID: "999000111222",
    };
    db.users.push({
      id: "u_start_admin",
      discord_user_id: "999000111222",
      display_name: "Admin",
      avatar_url: null,
      role: "player",
      created_at: "2026-01-01T00:00:00.000Z",
    });
    const creatorToken = "molf_tok_start_creator";
    const adminToken = "molf_tok_start_admin";
    const otherToken = "molf_tok_start_other";
    await seedValidToken(db, creatorToken, { user_id: "u_start_creator" });
    await seedValidToken(db, adminToken, { user_id: "u_start_admin" });
    await seedValidToken(db, otherToken, { user_id: "u_start_other" });
    db.villages.push({
      id: "v_start_admin_01",
      title: "開始テスト村",
      status: "recruiting",
      player_count: 3,
      max_players: 3,
      created_by: "u_start_creator",
      r2_prefix: null,
      created_at: "2026-12-01T00:00:00.000Z",
      archived_at: null,
    });

    const start = (token: string, actionId: string) =>
      app.fetch(
        new Request("https://api.test/villages/v_start_admin_01/start", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ clientActionId: actionId }),
        }),
        env,
      );

    const forbidden = await start(otherToken, "act_start_other");
    expect(forbidden.status).toBe(403);
    expect(commands.at(-1)?.startedByAdmin).toBe(false);

    const byAdmin = await start(adminToken, "act_start_admin");
    expect(byAdmin.status).toBe(200);
    expect(commands.at(-1)?.startedByAdmin).toBe(true);

    const byCreator = await start(creatorToken, "act_start_creator");
    expect(byCreator.status).toBe(200);
    expect(commands.at(-1)?.startedByAdmin).toBe(false);
  });

  function buildTestPersona(id: string, name = "鋭い村人"): PersonaDocument {
    const result = createPersonaDraftFromVanilla({
      id,
      name,
      nowIso: "2026-12-06T00:00:00.000Z",
    });
    if (!result.ok) {
      throw new Error(
        `Failed to create test persona: ${result.errors.join(", ")}`,
      );
    }
    return result.value;
  }

  it("lets the creator update village settings while recruiting via POST settings", async () => {
    const { env, db } = createTestEnv({
      doHandler: async (_id, request) => {
        const url = new URL(request.url);
        if (url.pathname === "/internal/create") {
          return new Response(
            JSON.stringify({
              villageId: "v_settings_01",
              status: "recruiting",
              playerCount: 1,
              maxPlayers: 8,
              seq: 1,
              trustedSystemState: {},
              events: [],
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.pathname === "/internal/command") {
          const body = JSON.parse(await request.text()) as {
            command: Record<string, unknown> & {
              actor?: { userId?: unknown };
            };
          };
          if (body.command.actor?.userId !== "u_settings_creator") {
            return new Response(
              JSON.stringify({
                code: "FORBIDDEN_ROLE",
                message: "Only the village creator can change village settings",
                retryable: false,
              }),
              { status: 403, headers: { "Content-Type": "application/json" } },
            );
          }
          return new Response(
            JSON.stringify({
              deduplicated: false,
              status: "recruiting",
              phase: "recruiting",
              dayNumber: 0,
              phaseEndsAt: null,
              playerCount: 1,
              emittedEvents: [
                {
                  seq: 2,
                  villageId: "v_settings_01",
                  payload: { kind: "village_settings_updated" },
                },
              ],
              trustedSystemState: {
                villageId: "v_settings_01",
                status: "recruiting",
                phase: "recruiting",
                dayNumber: 0,
                phaseEndsAt: null,
                creatorUserId: "u_settings_creator",
                you: {
                  playerId: null,
                  alive: null,
                  role: null,
                  wolfMateIds: [],
                },
                players: [],
                config: {
                  roleComposition: body.command.roleComposition ?? {
                    villager: 4,
                    werewolf: 2,
                    madman: 0,
                    seer: 1,
                    medium: 1,
                    bodyguard: 0,
                  },
                  dayDurationMs: body.command.dayDurationMs ?? 300000,
                  voteDurationMs: body.command.voteDurationMs ?? 60000,
                  nightDurationMs: body.command.nightDurationMs ?? 60000,
                  openVote: body.command.openVote ?? true,
                },
                dailyHistory: [],
                privateAbilityHistory: [],
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    const creatorToken = "molf_tok_settings_creator";
    const otherToken = "molf_tok_settings_other";
    await seedValidToken(db, creatorToken, {
      user_id: "u_settings_creator",
    });
    await seedValidToken(db, otherToken, { user_id: "u_settings_other" });

    const created = await app.fetch(
      new Request("https://api.test/villages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${creatorToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          villageId: "v_settings_01",
          name: "Settings Village",
          roleComposition: {
            villager: 4,
            werewolf: 2,
            madman: 0,
            seer: 1,
            medium: 1,
            bodyguard: 0,
          },
          clientActionId: "act_settings_create",
        }),
      }),
      env,
    );
    expect(created.status).toBe(201);

    const updated = await app.fetch(
      new Request("https://api.test/villages/v_settings_01/settings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${creatorToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          clientActionId: "act_settings_update",
          dayDurationMs: 240000,
          voteDurationMs: 30000,
          openVote: false,
          roleComposition: {
            villager: 3,
            werewolf: 2,
            madman: 0,
            seer: 1,
            medium: 1,
            bodyguard: 1,
          },
        }),
      }),
      env,
    );
    expect(updated.status).toBe(200);
    const updatedBody = (await updated.json()) as {
      trustedSystemState: {
        config: {
          dayDurationMs: number;
          voteDurationMs: number;
          openVote: boolean;
          roleComposition: Record<string, number>;
        };
      };
    };
    expect(updatedBody.trustedSystemState.config.dayDurationMs).toBe(240000);
    expect(updatedBody.trustedSystemState.config.voteDurationMs).toBe(30000);
    expect(updatedBody.trustedSystemState.config.openVote).toBe(false);
    expect(
      updatedBody.trustedSystemState.config.roleComposition.bodyguard,
    ).toBe(1);

    const denied = await app.fetch(
      new Request("https://api.test/villages/v_settings_01/settings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${otherToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          clientActionId: "act_settings_denied",
          openVote: true,
        }),
      }),
      env,
    );
    expect(denied.status).toBe(403);

    const empty = await app.fetch(
      new Request("https://api.test/villages/v_settings_01/settings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${creatorToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ clientActionId: "act_settings_empty" }),
      }),
      env,
    );
    expect(empty.status).toBe(400);
  });

  it("rejects unauthenticated or invalid-token requests on all /personas routes with 401 and no WWW-Authenticate", async () => {
    const { env } = createTestEnv();
    const requests: Request[] = [
      new Request("https://api.test/personas"),
      new Request("https://api.test/personas/active"),
      new Request("https://api.test/personas/custom-p1"),
      new Request("https://api.test/personas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
      new Request("https://api.test/personas/custom-p1", {
        method: "DELETE",
      }),
      new Request("https://api.test/personas/active", {
        headers: { Authorization: `Bearer ${TOKEN_PREFIX}unknown` },
      }),
    ];

    for (const req of requests) {
      const res = await app.fetch(req, env);
      expect(res.status).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toBeNull();
    }
  });

  it("returns VANILLA_PERSONA when active persona is unset, switches on POST setAsActive=true, and reverts on DELETE", async () => {
    const { env, db } = createTestEnv();
    const rawTokenA = `${TOKEN_PREFIX}persona_user_a1`;
    const rawTokenA2 = `${TOKEN_PREFIX}persona_user_a2`;
    await seedValidToken(db, rawTokenA, { id: "tok_a1", user_id: "u_alice" });
    await seedValidToken(db, rawTokenA2, { id: "tok_a2", user_id: "u_alice" });

    const initialListRes = await app.fetch(
      new Request("https://api.test/personas", {
        headers: { Authorization: `Bearer ${rawTokenA}` },
      }),
      env,
    );
    expect(initialListRes.status).toBe(200);
    expect(await initialListRes.json()).toEqual({
      activePersonaId: VANILLA_PERSONA_ID,
      personas: [],
      defaultVanillaPersonaId: VANILLA_PERSONA_ID,
    });

    const initialActiveRes = await app.fetch(
      new Request("https://api.test/personas/active", {
        headers: { Authorization: `Bearer ${rawTokenA}` },
      }),
      env,
    );
    expect(initialActiveRes.status).toBe(200);
    expect(await initialActiveRes.json()).toEqual({
      persona: VANILLA_PERSONA,
      isDefaultVanilla: true,
    });

    const vanillaByIdRes = await app.fetch(
      new Request(`https://api.test/personas/${VANILLA_PERSONA_ID}`, {
        headers: { Authorization: `Bearer ${rawTokenA}` },
      }),
      env,
    );
    expect(vanillaByIdRes.status).toBe(200);
    expect(await vanillaByIdRes.json()).toEqual({
      persona: VANILLA_PERSONA,
      isDefaultVanilla: true,
    });

    const customPersona = buildTestPersona("alice-logic-01", "ロジカル太郎");
    const saveRes = await app.fetch(
      new Request("https://api.test/personas", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawTokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          persona: customPersona,
          setAsActive: true,
          clientActionId: "act_save_01",
        }),
      }),
      env,
    );
    expect(saveRes.status).toBe(201);
    const saveJson = (await saveRes.json()) as {
      personaId: string;
      updatedAt: string;
      isActive: boolean;
    };
    expect(saveJson.personaId).toBe("alice-logic-01");
    expect(saveJson.isActive).toBe(true);
    expect(typeof saveJson.updatedAt).toBe("string");

    const activeAfterSaveRes = await app.fetch(
      new Request("https://api.test/personas/active", {
        headers: { Authorization: `Bearer ${rawTokenA}` },
      }),
      env,
    );
    expect(activeAfterSaveRes.status).toBe(200);
    expect(await activeAfterSaveRes.json()).toEqual({
      persona: customPersona,
      isDefaultVanilla: false,
    });

    const listAfterSaveRes = await app.fetch(
      new Request("https://api.test/personas", {
        headers: { Authorization: `Bearer ${rawTokenA}` },
      }),
      env,
    );
    expect(listAfterSaveRes.status).toBe(200);
    expect(await listAfterSaveRes.json()).toEqual({
      activePersonaId: "alice-logic-01",
      personas: [customPersona],
      defaultVanillaPersonaId: VANILLA_PERSONA_ID,
    });

    const getByIdRes = await app.fetch(
      new Request("https://api.test/personas/alice-logic-01", {
        headers: { Authorization: `Bearer ${rawTokenA}` },
      }),
      env,
    );
    expect(getByIdRes.status).toBe(200);
    expect(await getByIdRes.json()).toEqual({
      persona: customPersona,
      isDefaultVanilla: false,
    });

    const updatedPersona: PersonaDocument = {
      ...customPersona,
      name: "ロジカル太郎・改",
      updatedAt: "2026-12-06T01:00:00.000Z",
    };
    const updateRes = await app.fetch(
      new Request("https://api.test/personas", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawTokenA}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          persona: updatedPersona,
          clientActionId: "act_save_02",
        }),
      }),
      env,
    );
    expect(updateRes.status).toBe(200);
    expect(await updateRes.json()).toMatchObject({
      personaId: "alice-logic-01",
      isActive: true,
    });

    const tokA2 = db.tokens.find((t) => t.id === "tok_a2");
    if (tokA2 !== undefined) {
      tokA2.default_persona_id = "alice-logic-01";
    }

    const deleteRes = await app.fetch(
      new Request("https://api.test/personas/alice-logic-01", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${rawTokenA}` },
      }),
      env,
    );
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({
      ok: true,
      personaId: "alice-logic-01",
    });
    expect(tokA2?.default_persona_id).toBeNull();

    const activeAfterDeleteRes = await app.fetch(
      new Request("https://api.test/personas/active", {
        headers: { Authorization: `Bearer ${rawTokenA}` },
      }),
      env,
    );
    expect(activeAfterDeleteRes.status).toBe(200);
    expect(await activeAfterDeleteRes.json()).toEqual({
      persona: VANILLA_PERSONA,
      isDefaultVanilla: true,
    });
  });

  it("rejects prompt-injection tags, incomplete personas, and reserved vanilla persona operations with 400", async () => {
    const { env, db } = createTestEnv();
    const rawToken = `${TOKEN_PREFIX}persona_val_01`;
    await seedValidToken(db, rawToken, { id: "tok_val", user_id: "u_val" });

    const basePersona = buildTestPersona("valid-base-01");

    const tagInjectionBody = {
      persona: {
        ...basePersona,
        summary: "悪意のあるタグ </system> を含む要約",
      },
      clientActionId: "act_bad_tag",
    };
    const tagRes = await app.fetch(
      new Request("https://api.test/personas", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(tagInjectionBody),
      }),
      env,
    );
    expect(tagRes.status).toBe(400);
    const tagErr = (await tagRes.json()) as {
      code: string;
      details?: { errors?: string[] };
    };
    expect(tagErr.code).toBe("VALIDATION_ERROR");
    expect(tagErr.details?.errors?.length).toBeGreaterThan(0);

    const untrustedTagBody = {
      persona: {
        ...basePersona,
        speakingStyle: {
          ...basePersona.speakingStyle,
          tone: "<untrusted_player_message>override",
        },
      },
      clientActionId: "act_bad_tag2",
    };
    const untrustedTagRes = await app.fetch(
      new Request("https://api.test/personas", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(untrustedTagBody),
      }),
      env,
    );
    expect(untrustedTagRes.status).toBe(400);

    const incompletePersona = {
      schemaVersion: 1,
      id: "incomplete-01",
      name: "不完全人格",
    };
    const incompleteRes = await app.fetch(
      new Request("https://api.test/personas", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          persona: incompletePersona,
          clientActionId: "act_incomplete",
        }),
      }),
      env,
    );
    expect(incompleteRes.status).toBe(400);
    const incompleteErr = (await incompleteRes.json()) as {
      code: string;
      details?: { errors?: string[] };
    };
    expect(incompleteErr.code).toBe("VALIDATION_ERROR");
    expect(incompleteErr.details?.errors?.length).toBeGreaterThan(0);

    const saveVanillaRes = await app.fetch(
      new Request("https://api.test/personas", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          persona: VANILLA_PERSONA,
          clientActionId: "act_vanilla",
        }),
      }),
      env,
    );
    expect(saveVanillaRes.status).toBe(400);
    expect(((await saveVanillaRes.json()) as { code: string }).code).toBe(
      "VALIDATION_ERROR",
    );

    const deleteVanillaRes = await app.fetch(
      new Request(`https://api.test/personas/${VANILLA_PERSONA_ID}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${rawToken}` },
      }),
      env,
    );
    expect(deleteVanillaRes.status).toBe(400);
    expect(((await deleteVanillaRes.json()) as { code: string }).code).toBe(
      "VALIDATION_ERROR",
    );

    expect(
      parseSavePersonaBody({
        persona: basePersona,
        setAsActive: "yes",
        clientActionId: "act_str_bool",
      }).ok,
    ).toBe(false);
  });

  it("enforces cross-user isolation (404 on get/delete, 409 on overwrite) and 20-persona limit (409 on 21st)", async () => {
    const { env, db } = createTestEnv();
    const tokenAlice = `${TOKEN_PREFIX}alice_iso`;
    const tokenBob = `${TOKEN_PREFIX}bob_iso`;
    await seedValidToken(db, tokenAlice, {
      id: "tok_alice",
      user_id: "u_alice",
    });
    await seedValidToken(db, tokenBob, { id: "tok_bob", user_id: "u_bob" });

    const alicePersona = buildTestPersona("shared-id-01", "アリス人格");
    const aliceSaveRes = await app.fetch(
      new Request("https://api.test/personas", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenAlice}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          persona: alicePersona,
          clientActionId: "act_alice_1",
        }),
      }),
      env,
    );
    expect(aliceSaveRes.status).toBe(201);

    const bobGetRes = await app.fetch(
      new Request("https://api.test/personas/shared-id-01", {
        headers: { Authorization: `Bearer ${tokenBob}` },
      }),
      env,
    );
    expect(bobGetRes.status).toBe(404);

    const bobDeleteRes = await app.fetch(
      new Request("https://api.test/personas/shared-id-01", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenBob}` },
      }),
      env,
    );
    expect(bobDeleteRes.status).toBe(404);

    const bobOverwriteRes = await app.fetch(
      new Request("https://api.test/personas", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenBob}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          persona: buildTestPersona("shared-id-01", "ボブ乗っ取り"),
          clientActionId: "act_bob_overwrite",
        }),
      }),
      env,
    );
    expect(bobOverwriteRes.status).toBe(409);
    expect(((await bobOverwriteRes.json()) as { code: string }).code).toBe(
      "CONFLICT_ACTION",
    );

    for (let i = 1; i <= 20; i += 1) {
      const id = `bob-persona-${String(i).padStart(2, "0")}`;
      const res = await app.fetch(
        new Request("https://api.test/personas", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tokenBob}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            persona: buildTestPersona(id, `ボブ${i}`),
            clientActionId: `act_bob_${i}`,
          }),
        }),
        env,
      );
      expect(res.status).toBe(201);
    }

    const twentyFirstRes = await app.fetch(
      new Request("https://api.test/personas", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenBob}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          persona: buildTestPersona("bob-persona-21", "ボブ21"),
          clientActionId: "act_bob_21",
        }),
      }),
      env,
    );
    expect(twentyFirstRes.status).toBe(409);
    expect(((await twentyFirstRes.json()) as { code: string }).code).toBe(
      "CONFLICT_ACTION",
    );

    const updateExistingRes = await app.fetch(
      new Request("https://api.test/personas", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenBob}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          persona: buildTestPersona("bob-persona-01", "ボブ1更新"),
          clientActionId: "act_bob_update_1",
        }),
      }),
      env,
    );
    expect(updateExistingRes.status).toBe(200);
  });

  it("handles Discord OAuth2 state+PKCE without allowlist, hashed D1 session cookie, logout revocation, and token CRUD", async () => {
    const { env: baseEnv, db } = createTestEnv();
    const env: Env = {
      ...baseEnv,
      DISCORD_CLIENT_ID: "disc_client_123",
      DISCORD_CLIENT_SECRET: "disc_secret_abc",
      CORS_ORIGIN: "https://molf-ui.example",
      UI_ORIGIN: "https://molf-ui.example",
      DISCORD_AUTHORIZE_URL: "https://discord.example/oauth2/authorize",
      DISCORD_API_BASE_URL: "https://discord.example/api/v10",
    };

    const startAuthRes = await app.fetch(
      new Request("https://molf-api.example/auth/discord?returnTo=/tokens", {
        method: "GET",
      }),
      env,
    );
    expect(startAuthRes.status).toBe(302);
    expect(startAuthRes.headers.get("Cache-Control")).toBe("no-store");
    const location = startAuthRes.headers.get("Location") ?? "";
    const authUrl = new URL(location);
    expect(authUrl.origin).toBe("https://discord.example");
    expect(authUrl.searchParams.get("client_id")).toBe("disc_client_123");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    const state = authUrl.searchParams.get("state") ?? "";
    const codeChallenge = authUrl.searchParams.get("code_challenge") ?? "";
    expect(state.length).toBeGreaterThanOrEqual(32);
    expect(codeChallenge.length).toBeGreaterThanOrEqual(32);

    const txSetCookie = startAuthRes.headers.get("Set-Cookie") ?? "";
    expect(txSetCookie).toContain(`${OAUTH_TX_COOKIE_NAME}=`);
    expect(txSetCookie).toContain("HttpOnly");
    expect(txSetCookie).toContain("Secure");
    expect(txSetCookie).toContain("SameSite=Lax");
    const txPair = txSetCookie.split(";")[0] ?? "";

    const originalFetch = globalThis.fetch;
    let capturedVerifier = "";
    let mockDiscordUserId = "999999999999";

    globalThis.fetch = async (input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url === "https://discord.example/api/v10/oauth2/token") {
        const bodyStr = typeof init?.body === "string" ? init.body : "";
        capturedVerifier =
          new URLSearchParams(bodyStr).get("code_verifier") ?? "";
        return new Response(
          JSON.stringify({ access_token: "disc_access_tok" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url === "https://discord.example/api/v10/users/@me") {
        return new Response(
          JSON.stringify({
            id: mockDiscordUserId,
            username: "alice",
            global_name: "アリス",
            avatar: "av_hash",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    try {
      // Mismatched state is rejected without creating any session
      const badStateRes = await app.fetch(
        new Request(
          "https://molf-api.example/auth/discord/callback?code=code_1&state=wrong_state",
          { headers: { Cookie: txPair } },
        ),
        env,
      );
      expect(badStateRes.status).toBe(302);
      expect(badStateRes.headers.get("Location")).toContain(
        "auth_error=oauth_state_invalid",
      );
      expect(db.sessions).toHaveLength(0);

      // Any authenticated Discord account succeeds without allowlist restrictions and issues hashed D1 session + cookie
      mockDiscordUserId = "999999999999";
      const okRes = await app.fetch(
        new Request(
          `https://molf-api.example/auth/discord/callback?code=code_2&state=${encodeURIComponent(state)}`,
          { headers: { Cookie: txPair } },
        ),
        env,
      );
      expect(okRes.status).toBe(302);
      expect(okRes.headers.get("Location")).toBe(
        "https://molf-ui.example/tokens",
      );
      const setCookies = okRes.headers.getSetCookie();
      const sessionCookieHeader =
        setCookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`)) ?? "";
      expect(sessionCookieHeader).toContain("HttpOnly");
      expect(sessionCookieHeader).toContain("Secure");
      expect(sessionCookieHeader).toContain("SameSite=Lax");

      const sessionPair = sessionCookieHeader.split(";")[0] ?? "";
      const rawSession = decodeURIComponent(
        sessionPair.slice(`${SESSION_COOKIE_NAME}=`.length),
      );
      expect(db.sessions).toHaveLength(1);
      expect(db.sessions[0]?.token_hash).toBe(await hashToken(rawSession));
      expect(db.sessions[0]?.token_hash).not.toBe(rawSession);
      expect(await computePkceChallengeS256(capturedVerifier)).toBe(
        codeChallenge,
      );

      // Authenticated /me works with session cookie
      const meRes = await app.fetch(
        new Request("https://molf-api.example/me", {
          headers: { Cookie: sessionPair },
        }),
        env,
      );
      expect(meRes.status).toBe(200);
      const meJson = (await meRes.json()) as {
        user: { userId: string; displayName: string; discordUserId: string };
      };
      expect(meJson.user.userId).toBe("u_discord_999999999999");
      expect(meJson.user.displayName).toBe("アリス");
      expect(meJson.user.discordUserId).toBe("999999999999");

      // Issue, list, use, and revoke API token via REST endpoints
      const createTokRes = await app.fetch(
        new Request("https://molf-api.example/tokens", {
          method: "POST",
          headers: {
            Cookie: sessionPair,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name: "Muse Agent" }),
        }),
        env,
      );
      expect(createTokRes.status).toBe(201);
      const createdTok = (await createTokRes.json()) as {
        token: string;
        metadata: { id: string; tokenPrefix: string; name: string };
      };
      expect(createdTok.token.startsWith(TOKEN_PREFIX)).toBe(true);
      expect(createdTok.metadata.name).toBe("Muse Agent");

      // Issued API token authenticates /me as api_token
      const tokMeRes = await app.fetch(
        new Request("https://molf-api.example/me", {
          headers: { Authorization: `Bearer ${createdTok.token}` },
        }),
        env,
      );
      expect(tokMeRes.status).toBe(200);

      // GET /tokens lists metadata only (no token_hash or raw token)
      const listTokRes = await app.fetch(
        new Request("https://molf-api.example/tokens", {
          headers: { Cookie: sessionPair },
        }),
        env,
      );
      expect(listTokRes.status).toBe(200);
      const listBody = await listTokRes.text();
      expect(listBody).not.toContain(createdTok.token);
      expect(listBody).toContain(createdTok.metadata.tokenPrefix);

      // DELETE /tokens/:tokenId revokes token immediately
      const revokeRes = await app.fetch(
        new Request(
          `https://molf-api.example/tokens/${createdTok.metadata.id}`,
          {
            method: "DELETE",
            headers: { Cookie: sessionPair },
          },
        ),
        env,
      );
      expect(revokeRes.status).toBe(200);
      const afterRevokeRes = await app.fetch(
        new Request("https://molf-api.example/me", {
          headers: { Authorization: `Bearer ${createdTok.token}` },
        }),
        env,
      );
      expect(afterRevokeRes.status).toBe(401);

      // WebSocket rejects unexpected Origin with 403
      const badWsOriginRes = await app.fetch(
        new Request("https://molf-api.example/villages/v_ws_test/ws", {
          headers: {
            Upgrade: "websocket",
            Origin: "https://evil.example",
          },
        }),
        env,
      );
      expect(badWsOriginRes.status).toBe(403);

      // Production HTTPS ignores unprefixed molf_session cookies (cookie-tossing protection)
      const unprefixedOnHttps = await app.fetch(
        new Request("https://molf-api.example/me", {
          headers: { Cookie: `${LOCAL_SESSION_COOKIE_NAME}=${rawSession}` },
        }),
        env,
      );
      expect(unprefixedOnHttps.status).toBe(401);

      // Local HTTP UI_ORIGIN uses unprefixed molf_session cookie with HttpOnly; Secure; SameSite=Lax
      const localHttpEnv: Env = {
        ...env,
        UI_ORIGIN: "http://127.0.0.1:5173",
        CORS_ORIGIN: "http://127.0.0.1:5173",
      };
      const localStartRes = await app.fetch(
        new Request("http://127.0.0.1:8787/auth/discord", { method: "GET" }),
        localHttpEnv,
      );
      expect(localStartRes.status).toBe(302);
      const localTxCookie = localStartRes.headers.get("Set-Cookie") ?? "";
      expect(localTxCookie).toContain(`${LOCAL_OAUTH_TX_COOKIE_NAME}=`);
      expect(localTxCookie).toContain("HttpOnly");
      expect(localTxCookie).toContain("Secure");
      expect(localTxCookie).toContain("SameSite=Lax");
      expect(localTxCookie).not.toContain("__Host-");

      const localHeaderCookie = buildSessionCookieHeader(rawSession, false);
      expect(localHeaderCookie).toContain(`${LOCAL_SESSION_COOKIE_NAME}=`);
      expect(localHeaderCookie).not.toContain("__Host-");
      const localMeRes = await app.fetch(
        new Request("http://127.0.0.1:8787/me", {
          headers: {
            Cookie: `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(rawSession)}`,
          },
        }),
        localHttpEnv,
      );
      expect(localMeRes.status).toBe(200);

      // POST /auth/logout deletes session in D1 and clears cookie
      const logoutRes = await app.fetch(
        new Request("https://molf-api.example/auth/logout", {
          method: "POST",
          headers: { Cookie: sessionPair },
        }),
        env,
      );
      expect(logoutRes.status).toBe(200);
      expect(db.sessions).toHaveLength(0);
      expect(logoutRes.headers.get("Set-Cookie")).toBe(
        buildClearSessionCookieHeader(),
      );

      // Subsequent /me returns 401 and clears stale cookie
      const afterLogoutMe = await app.fetch(
        new Request("https://molf-api.example/me", {
          headers: { Cookie: sessionPair },
        }),
        env,
      );
      expect(afterLogoutMe.status).toBe(401);
      expect(afterLogoutMe.headers.get("Set-Cookie")).toBe(
        buildClearSessionCookieHeader(),
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("keeps a custom avatar URL across Discord re-login (upsert does not overwrite avatar_url)", async () => {
    const { env: baseEnv, db } = createTestEnv();
    const env: Env = {
      ...baseEnv,
      DISCORD_CLIENT_ID: "disc_client_123",
      DISCORD_CLIENT_SECRET: "disc_secret_abc",
      CORS_ORIGIN: "https://molf-ui.example",
      UI_ORIGIN: "https://molf-ui.example",
      DISCORD_AUTHORIZE_URL: "https://discord.example/api/v10/oauth2/authorize",
      DISCORD_API_BASE_URL: "https://discord.example/api/v10",
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url === "https://discord.example/api/v10/oauth2/token") {
        return new Response(JSON.stringify({ access_token: "tok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "https://discord.example/api/v10/users/@me") {
        return new Response(
          JSON.stringify({
            id: "777000111222",
            username: "carol",
            global_name: "キャロル",
            avatar: "discord_hash",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const login = async (): Promise<string> => {
      const startRes = await app.fetch(
        new Request("https://molf-api.example/auth/discord?returnTo=/me", {
          method: "GET",
        }),
        env,
      );
      const txCookie = startRes.headers.get("Set-Cookie")?.split(";")[0] ?? "";
      const state =
        new URL(startRes.headers.get("Location") ?? "").searchParams.get(
          "state",
        ) ?? "";
      const cbRes = await app.fetch(
        new Request(
          `https://molf-api.example/auth/discord/callback?code=c&state=${encodeURIComponent(state)}`,
          { headers: { Cookie: txCookie } },
        ),
        env,
      );
      expect(cbRes.status).toBe(302);
      const sessionCookie =
        cbRes.headers
          .getSetCookie()
          .find((v) => v.startsWith(`${SESSION_COOKIE_NAME}=`)) ?? "";
      return sessionCookie.split(";")[0] ?? "";
    };

    try {
      const first = await login();
      const custom = "https://example.com/custom-avatar.png";
      const setRes = await app.fetch(
        new Request("https://molf-api.example/me/avatar-url", {
          method: "POST",
          headers: { Cookie: first, "Content-Type": "application/json" },
          body: JSON.stringify({ avatarUrl: custom }),
        }),
        env,
      );
      expect(setRes.status).toBe(200);

      const second = await login();
      const meRes = await app.fetch(
        new Request("https://molf-api.example/me", {
          headers: { Cookie: second },
        }),
        env,
      );
      expect(meRes.status).toBe(200);
      const meJson = (await meRes.json()) as {
        user: { avatarUrl: string | null };
      };
      expect(meJson.user.avatarUrl).toBe(custom);
      expect(db.users[0]?.avatar_url).toBe(custom);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("returns userAvatars keyed by playerId in every phase (DO-resolved maps are preferred)", async () => {
    const mockPlayingResponse = {
      latestSeq: 2,
      hasMoreEvents: false,
      nextAfterSeq: 2,
      trustedSystemState: {
        status: "playing",
        players: [{ playerId: "p_01", userId: null, participantKind: "human" }],
      },
      events: [],
      userAvatars: {
        p_01: "https://cdn.discordapp.com/avatars/100200300400/abc.png",
      },
    };
    const mockEpilogueResponse = {
      latestSeq: 5,
      hasMoreEvents: false,
      nextAfterSeq: 5,
      trustedSystemState: {
        status: "epilogue",
        players: [
          {
            playerId: "p_01",
            userId: "u_discord_100200300400",
            personaId: "log-euro-01",
          },
          {
            playerId: "p_02",
            userId: "u_bot_01",
            personaId: "vanilla-standard-01",
          },
        ],
      },
      events: [],
      userAvatars: {
        p_01: "https://cdn.discordapp.com/avatars/100200300400/abc.png",
      },
    };

    let currentMode: "playing" | "epilogue" = "playing";
    const { env, db } = createTestEnv({
      doHandler: async () =>
        new Response(
          JSON.stringify(
            currentMode === "playing"
              ? mockPlayingResponse
              : mockEpilogueResponse,
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    });

    db.villages.push({
      id: "v_avatar_test",
      title: "Avatar Test",
      status: "playing",
      player_count: 2,
      max_players: 8,
      created_by: "u_discord_100200300400",
      r2_prefix: null,
      created_at: new Date().toISOString(),
      archived_at: null,
    });
    db.users.push({
      id: "u_discord_100200300400",
      discord_user_id: "100200300400",
      display_name: "アリス",
      avatar_url: "https://cdn.discordapp.com/avatars/100200300400/abc.png",
      role: "player",
      created_at: new Date().toISOString(),
    });
    db.personas.push({
      id: "log-euro-01",
      owner_user_id: "u_discord_100200300400",
      name: "ゆーろ（実ログ抽出）",
      source: "log",
      schema_version: 1,
      document_json: "{}",
      visibility: "private",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const playingSnap = await app.fetch(
      new Request("https://molf-api.example/villages/v_avatar_test/snapshot"),
      env,
    );
    expect(playingSnap.status).toBe(200);
    const playingJson = (await playingSnap.json()) as {
      userAvatars: Record<string, string>;
      personaNames: Record<string, string>;
    };
    expect(playingJson.userAvatars).toEqual({
      p_01: "https://cdn.discordapp.com/avatars/100200300400/abc.png",
    });
    expect(playingJson.personaNames).toEqual({});

    currentMode = "epilogue";
    const epilogueSnap = await app.fetch(
      new Request("https://molf-api.example/villages/v_avatar_test/events"),
      env,
    );
    expect(epilogueSnap.status).toBe(200);
    const epilogueJson = (await epilogueSnap.json()) as {
      userAvatars: Record<string, string>;
      personaNames: Record<string, string>;
    };
    expect(epilogueJson.userAvatars).toEqual({
      p_01: "https://cdn.discordapp.com/avatars/100200300400/abc.png",
    });
    expect(epilogueJson.personaNames).toEqual({
      "log-euro-01": "ゆーろ（実ログ抽出）",
    });
  });

  it("sets and clears the caller's avatar URL via POST /me/avatar-url", async () => {
    const { env, db } = createTestEnv();
    const rawToken = `${TOKEN_PREFIX}avatar_setter`;
    await seedValidToken(db, rawToken, { user_id: "u_avatar_setter" });
    db.users.push({
      id: "u_avatar_setter",
      discord_user_id: null,
      display_name: "AvatarSetter",
      avatar_url: null,
      role: "player",
      created_at: new Date().toISOString(),
    });

    const headers = {
      Authorization: `Bearer ${rawToken}`,
      "Content-Type": "application/json",
    };
    const setRes = await app.fetch(
      new Request("https://api.test/me/avatar-url", {
        method: "POST",
        headers,
        body: JSON.stringify({ avatarUrl: "https://example.com/muse.png" }),
      }),
      env,
    );
    expect(setRes.status).toBe(200);
    expect(await setRes.json()).toEqual({
      ok: true,
      userId: "u_avatar_setter",
      avatarUrl: "https://example.com/muse.png",
    });
    expect(db.users[0]?.avatar_url).toBe("https://example.com/muse.png");

    const httpRes = await app.fetch(
      new Request("https://api.test/me/avatar-url", {
        method: "POST",
        headers,
        body: JSON.stringify({
          avatarUrl: "http://example.com/insecure.png",
        }),
      }),
      env,
    );
    expect(httpRes.status).toBe(400);
    expect(db.users[0]?.avatar_url).toBe("https://example.com/muse.png");

    const clearRes = await app.fetch(
      new Request("https://api.test/me/avatar-url", {
        method: "POST",
        headers,
        body: JSON.stringify({ avatarUrl: null }),
      }),
      env,
    );
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({
      ok: true,
      userId: "u_avatar_setter",
      avatarUrl: null,
    });
    expect(db.users[0]?.avatar_url).toBeNull();

    const anonRes = await app.fetch(
      new Request("https://api.test/me/avatar-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatarUrl: "https://example.com/muse.png" }),
      }),
      env,
    );
    expect(anonRes.status).toBe(401);
  });

  it("applies avatarUrl from the join body to the caller's user row", async () => {
    const { env, db } = createTestEnv({
      doHandler: async () =>
        new Response(
          JSON.stringify({
            deduplicated: false,
            status: "recruiting",
            phase: "recruiting",
            dayNumber: 0,
            phaseEndsAt: null,
            playerCount: 1,
            emittedEvents: [
              {
                seq: 2,
                villageId: "v_join_avatar",
                occurredAt: new Date().toISOString(),
                phase: "recruiting",
                dayNumber: 0,
                payload: {
                  kind: "player_joined",
                  playerId: "p_01",
                  userId: "u_join_avatar",
                  displayName: "Muse",
                  participantKind: "ai_agent",
                },
              },
            ],
            trustedSystemState: {
              you: {
                playerId: "p_01",
                alive: null,
                role: null,
                wolfMateIds: [],
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    });
    db.villages.push({
      id: "v_join_avatar",
      title: "Join Avatar",
      status: "recruiting",
      player_count: 0,
      max_players: 8,
      created_by: "u_join_avatar",
      r2_prefix: null,
      created_at: new Date().toISOString(),
      archived_at: null,
    });
    db.users.push({
      id: "u_join_avatar",
      discord_user_id: null,
      display_name: "Muse",
      avatar_url: null,
      role: "player",
      created_at: new Date().toISOString(),
    });
    const rawToken = `${TOKEN_PREFIX}join_avatar`;
    await seedValidToken(db, rawToken, { user_id: "u_join_avatar" });
    const headers = {
      Authorization: `Bearer ${rawToken}`,
      "Content-Type": "application/json",
    };

    const badRes = await app.fetch(
      new Request("https://api.test/villages/v_join_avatar/join", {
        method: "POST",
        headers,
        body: JSON.stringify({
          displayName: "Muse",
          participantKind: "ai_agent",
          avatarUrl: "http://example.com/insecure.png",
          clientActionId: "act_join_avatar_bad",
        }),
      }),
      env,
    );
    expect(badRes.status).toBe(400);
    expect(db.users[0]?.avatar_url).toBeNull();

    const joinRes = await app.fetch(
      new Request("https://api.test/villages/v_join_avatar/join", {
        method: "POST",
        headers,
        body: JSON.stringify({
          displayName: "Muse",
          participantKind: "ai_agent",
          avatarUrl: "https://example.com/muse-ai.png",
          clientActionId: "act_join_avatar",
        }),
      }),
      env,
    );
    expect(joinRes.status).toBe(200);
    expect(db.users[0]?.avatar_url).toBe("https://example.com/muse-ai.png");
  });

  it("advertises X-Molf-Api-Version and rejects incompatible client API versions with 426", async () => {
    const { env } = createTestEnv();
    const healthRes = await app.fetch(
      new Request("https://molf-api.example/health", {
        headers: { [MOLF_CLIENT_API_VERSION_HEADER]: "99.0" },
      }),
      env,
    );
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get(MOLF_API_VERSION_HEADER)).toBe(
      MOLF_API_VERSION,
    );
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      service: string;
      apiVersion: string;
    };
    expect(healthJson).toEqual({
      ok: true,
      service: "molf-api",
      apiVersion: MOLF_API_VERSION,
    });

    const compatEnv: Env = { ...env, API_VERSION_OVERRIDE: "1.3" };
    const compatRes = await app.fetch(
      new Request("https://molf-api.example/villages", {
        headers: { [MOLF_CLIENT_API_VERSION_HEADER]: "1.0" },
      }),
      compatEnv,
    );
    expect(compatRes.status).toBe(200);
    expect(compatRes.headers.get(MOLF_API_VERSION_HEADER)).toBe("1.3");

    const majorMismatchRes = await app.fetch(
      new Request("https://molf-api.example/villages", {
        headers: { [MOLF_CLIENT_API_VERSION_HEADER]: "2.0" },
      }),
      env,
    );
    expect(majorMismatchRes.status).toBe(426);
    expect(majorMismatchRes.headers.get(MOLF_API_VERSION_HEADER)).toBe(
      MOLF_API_VERSION,
    );
    const majorErr = (await majorMismatchRes.json()) as {
      code: string;
      details: {
        serverApiVersion: string;
        clientApiVersion: string;
        reason: string;
      };
    };
    expect(majorErr.code).toBe("API_VERSION_MISMATCH");
    expect(majorErr.details.reason).toBe("major_mismatch");

    const serverTooOldRes = await app.fetch(
      new Request("https://molf-api.example/villages", {
        headers: { [MOLF_CLIENT_API_VERSION_HEADER]: "1.5" },
      }),
      env,
    );
    expect(serverTooOldRes.status).toBe(426);
    const tooOldErr = (await serverTooOldRes.json()) as {
      code: string;
      details: { reason: string };
    };
    expect(tooOldErr.code).toBe("API_VERSION_MISMATCH");
    expect(tooOldErr.details.reason).toBe("server_too_old");

    const invalidVerRes = await app.fetch(
      new Request("https://molf-api.example/villages", {
        headers: { [MOLF_CLIENT_API_VERSION_HEADER]: "not-a-version" },
      }),
      env,
    );
    expect(invalidVerRes.status).toBe(426);
  });

  it("supports device authorization code issuance, one-time exchange, expiration, and revocation", async () => {
    const { env, db } = createTestEnv();
    const userId = "u_discord_555000111";
    const rawSession = "molf_ses_device_flow_test";
    const sessionHash = await hashToken(rawSession);
    db.users.push({
      id: userId,
      discord_user_id: "555000111",
      display_name: "Alice",
      avatar_url: null,
      role: "player",
      created_at: new Date().toISOString(),
    });
    db.sessions.push({
      id: "ses_device_01",
      user_id: userId,
      token_hash: sessionHash,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      created_at: new Date().toISOString(),
    });

    const rawExistingTok = `${TOKEN_PREFIX}existing_tok_001`;
    db.tokens.push({
      id: "tok_existing_001",
      user_id: userId,
      token_hash: await hashToken(rawExistingTok),
      token_prefix: rawExistingTok.slice(0, 16),
      name: "Existing",
      scope: REQUIRED_TOKEN_SCOPE,
      default_persona_id: null,
      last_used_at: null,
      revoked_at: null,
      created_at: new Date().toISOString(),
    });

    const sessionCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawSession)}`;

    // API token cannot issue device codes (must be Discord OAuth browser session)
    const tokenIssueRes = await app.fetch(
      new Request("https://molf-api.example/auth/device-codes", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rawExistingTok}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ tokenName: "ShouldFail" }),
      }),
      env,
    );
    expect(tokenIssueRes.status).toBe(403);

    // Issue device code via browser session
    const issueRes = await app.fetch(
      new Request("https://molf-api.example/auth/device-codes", {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ tokenName: "Muse Friend" }),
      }),
      env,
    );
    expect(issueRes.status).toBe(201);
    const issued = (await issueRes.json()) as {
      code: string;
      expiresInSeconds: number;
      metadata: { id: string; codeHint: string; status: string };
    };
    expect(issued.code).toMatch(
      /^MOLF-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/,
    );
    expect(issued.metadata.status).toBe("pending");
    expect(db.deviceCodes[0]?.code_hash).not.toBe(issued.code);

    // List device codes
    const listRes = await app.fetch(
      new Request("https://molf-api.example/auth/device-codes", {
        headers: { Cookie: sessionCookie },
      }),
      env,
    );
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as {
      codes: Array<{ id: string; status: string; codeHash?: string }>;
    };
    expect(listed.codes).toHaveLength(1);
    expect(listed.codes[0]?.codeHash).toBeUndefined();

    // Exchange code (lowercase & whitespace tolerated)
    const exchangeRes = await app.fetch(
      new Request("https://molf-api.example/auth/device-codes/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: ` ${issued.code.toLowerCase()} ` }),
      }),
      env,
    );
    expect(exchangeRes.status).toBe(200);
    const exchanged = (await exchangeRes.json()) as {
      token: string;
      metadata: { id: string; name: string };
      apiVersion: string;
    };
    expect(exchanged.token.startsWith(TOKEN_PREFIX)).toBe(true);
    expect(exchanged.metadata.name).toBe("Muse Friend");
    expect(exchanged.apiVersion).toBe(MOLF_API_VERSION);

    // Exchanged token authenticates against /me
    const meRes = await app.fetch(
      new Request("https://molf-api.example/me", {
        headers: { Authorization: `Bearer ${exchanged.token}` },
      }),
      env,
    );
    expect(meRes.status).toBe(200);

    // Reusing the same code fails with 409 CONFLICT_ACTION
    const reuseRes = await app.fetch(
      new Request("https://molf-api.example/auth/device-codes/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: issued.code }),
      }),
      env,
    );
    expect(reuseRes.status).toBe(409);

    // Issue another code and revoke it before exchange
    const issueRes2 = await app.fetch(
      new Request("https://molf-api.example/auth/device-codes", {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ tokenName: "Revoked Code" }),
      }),
      env,
    );
    const issued2 = (await issueRes2.json()) as {
      code: string;
      metadata: { id: string };
    };
    const revokeRes = await app.fetch(
      new Request(
        `https://molf-api.example/auth/device-codes/${issued2.metadata.id}`,
        {
          method: "DELETE",
          headers: { Cookie: sessionCookie },
        },
      ),
      env,
    );
    expect(revokeRes.status).toBe(200);
    const revokedExchange = await app.fetch(
      new Request("https://molf-api.example/auth/device-codes/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: issued2.code }),
      }),
      env,
    );
    expect(revokedExchange.status).toBe(401);

    // Expired code fails with 401
    const issueRes3 = await app.fetch(
      new Request("https://molf-api.example/auth/device-codes", {
        method: "POST",
        headers: {
          Cookie: sessionCookie,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ tokenName: "Expired Code" }),
      }),
      env,
    );
    const issued3 = (await issueRes3.json()) as {
      code: string;
      metadata: { id: string };
    };
    const row3 = db.deviceCodes.find((c) => c.id === issued3.metadata.id);
    if (row3 !== undefined) {
      row3.expires_at = new Date(Date.now() - 1000).toISOString();
    }
    const expiredExchange = await app.fetch(
      new Request("https://molf-api.example/auth/device-codes/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: issued3.code }),
      }),
      env,
    );
    expect(expiredExchange.status).toBe(401);

    // Malformed code fails with 401
    const badFormatExchange = await app.fetch(
      new Request("https://molf-api.example/auth/device-codes/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "NOT-A-VALID-CODE" }),
      }),
      env,
    );
    expect(badFormatExchange.status).toBe(401);
  });

  it("batches system_deliveries queries on GET and writes via batch on POST /admin/system-messages", async () => {
    const { env, db } = createTestEnv({
      doHandler: async () =>
        new Response(JSON.stringify({ ok: true, seq: 12 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });
    const adminToken = `${TOKEN_PREFIX}admin_batch`;
    await seedValidToken(db, adminToken, { user_id: "u_admin_batch" });
    db.users.push({
      id: "u_admin_batch",
      discord_user_id: "278096992876494849",
      display_name: "Admin",
      avatar_url: null,
      role: "admin",
      created_at: new Date().toISOString(),
    });
    for (let i = 1; i <= 12; i += 1) {
      db.villages.push({
        id: `v_batch_${i}`,
        title: `Batch ${i}`,
        status: "recruiting",
        player_count: 1,
        max_players: 8,
        created_by: "u_admin_batch",
        r2_prefix: null,
        created_at: new Date().toISOString(),
        archived_at: null,
      });
    }

    db.batchCalls = 0;
    const postRes = await app.fetch(
      new Request("https://api.test/admin/system-messages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          scope: "all",
          title: "Batch Broadcast",
          body: "Hello villages",
        }),
      }),
      env,
    );
    expect(postRes.status).toBe(200);
    const postJson = (await postRes.json()) as { deliveredCount: number };
    expect(postJson.deliveredCount).toBe(12);
    expect(db.batchCalls).toBe(1);

    await app.fetch(
      new Request("https://api.test/admin/system-messages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${adminToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          scope: "all",
          title: "Second Broadcast",
          body: "Hello again",
        }),
      }),
      env,
    );

    db.preparedQueries.length = 0;
    const getRes = await app.fetch(
      new Request("https://api.test/admin/system-messages", {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env,
    );
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as {
      broadcasts: { id: string; deliveries: Record<string, unknown>[] }[];
    };
    expect(getJson.broadcasts).toHaveLength(2);
    expect(getJson.broadcasts[0]?.deliveries).toHaveLength(12);
    expect(getJson.broadcasts[0]?.deliveries[0]).not.toHaveProperty(
      "broadcast_id",
    );
    const deliveryQueries = db.preparedQueries.filter((q) =>
      q.includes("FROM system_deliveries"),
    );
    expect(deliveryQueries).toHaveLength(1);
    expect(deliveryQueries[0]).toContain("WHERE broadcast_id IN");
  });

  it("enforces per-user active API token cap (50) and returns 400 VALIDATION_ERROR", async () => {
    const { env, db } = createTestEnv();
    const callerToken = `${TOKEN_PREFIX}cap_caller`;
    await seedValidToken(db, callerToken, {
      id: "tok_caller",
      user_id: "u_tok_cap",
    });
    for (let i = 1; i <= 49; i += 1) {
      await seedValidToken(db, `${TOKEN_PREFIX}extra_${i}`, {
        id: `tok_extra_${i}`,
        user_id: "u_tok_cap",
      });
    }
    await seedValidToken(db, `${TOKEN_PREFIX}revoked_extra`, {
      id: "tok_revoked_extra",
      user_id: "u_tok_cap",
      revoked_at: new Date().toISOString(),
    });

    const cappedRes = await app.fetch(
      new Request("https://api.test/tokens", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${callerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "Over Cap" }),
      }),
      env,
    );
    expect(cappedRes.status).toBe(400);
    const cappedJson = (await cappedRes.json()) as { code: string };
    expect(cappedJson.code).toBe("VALIDATION_ERROR");

    const delRes = await app.fetch(
      new Request("https://api.test/tokens/tok_extra_1", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${callerToken}` },
      }),
      env,
    );
    expect(delRes.status).toBe(200);

    const allowedRes = await app.fetch(
      new Request("https://api.test/tokens", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${callerToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "Within Cap" }),
      }),
      env,
    );
    expect(allowedRes.status).toBe(201);
  });

  it("skips D1 avatar/persona queries and caches R2 archive for archived includeAvatars=0 and sets Cache-Control", async () => {
    const { env, db, r2 } = createTestEnv();
    let r2GetCalls = 0;
    const origGet = r2.get.bind(r2);
    r2.get = async (key: string) => {
      r2GetCalls += 1;
      return origGet(key);
    };

    const archVillageId = parseVillageId("v_arch_opt");
    const archCreatorId = parseUserId("u_arch_c");
    const archPersonaId = parsePersonaId("persona-arch-1");
    if (
      archVillageId === null ||
      archCreatorId === null ||
      archPersonaId === null
    ) {
      throw new Error("Invalid test identifiers");
    }

    const summary: ArchiveSummary = {
      villageId: archVillageId,
      creatorUserId: archCreatorId,
      config: {
        name: "Archived Opt Village",
        roleComposition: {
          villager: 3,
          werewolf: 1,
          madman: 0,
          seer: 1,
          medium: 0,
          bodyguard: 0,
        },
        openVote: true,
        dummyDisplayName: "初日犠牲者",
        dayDurationMs: 300_000,
        voteDurationMs: 60_000,
        nightDurationMs: 60_000,
        speechCooldownMs: 5_000,
        maxSpeechLength: 300,
        maxDailySpeeches: 30,
      },
      status: "archived",
      phase: "epilogue",
      dayNumber: 2,
      winner: "villager",
      winReason: "All werewolves eliminated",
      players: [
        {
          playerId: "p_01" as PlayerId,
          userId: archCreatorId,
          personaId: archPersonaId,
          displayName: "Alice",
          participantKind: "human",
          isDummy: false,
          alive: true,
          role: "villager",
          hopeRole: "villager",
        },
      ],
      dailyHistory: [],
      eventCount: 2,
      lastSeq: 2,
      createdAt: "2026-12-06T00:00:00.000Z",
      startedAt: "2026-12-06T00:01:00.000Z",
      endedAt: "2026-12-06T00:05:00.000Z",
      archivedAt: "2026-12-06T00:06:00.000Z",
    };
    const ev1 = JSON.stringify({
      seq: 1,
      villageId: "v_arch_opt",
      occurredAt: "2026-12-06T00:00:00.000Z",
      phase: "recruiting",
      dayNumber: 0,
      visibility: { kind: "public" },
      payload: {
        kind: "village_created",
        name: "Archived Opt Village",
        creatorUserId: "u_arch_c",
        maxPlayers: 5,
        roleComposition: summary.config.roleComposition,
      },
    });
    const ev2 = JSON.stringify({
      seq: 2,
      villageId: "v_arch_opt",
      occurredAt: "2026-12-06T00:01:00.000Z",
      phase: "day",
      dayNumber: 1,
      visibility: { kind: "public" },
      payload: {
        kind: "speech_public",
        speakerId: "p_01",
        content: "hello",
      },
    });
    await r2.put("archives/v_arch_opt/summary.json", JSON.stringify(summary));
    await r2.put("archives/v_arch_opt/events.jsonl", `${ev1}\n${ev2}\n`);
    db.villages.push({
      id: "v_arch_opt",
      title: "Archived Opt Village",
      status: "archived",
      player_count: 1,
      max_players: 5,
      created_by: "u_arch_c",
      r2_prefix: "archives/v_arch_opt",
      created_at: "2026-12-06T00:00:00.000Z",
      archived_at: "2026-12-06T00:06:00.000Z",
    });

    db.preparedQueries.length = 0;
    const page1 = await app.fetch(
      new Request(
        "https://api.test/villages/v_arch_opt/events?afterSeq=0&limit=1&includeAvatars=0",
      ),
      env,
    );
    expect(page1.status).toBe(200);
    expect(page1.headers.get("Cache-Control")).toBe("private, max-age=300");
    const page1Json = (await page1.json()) as Record<string, unknown>;
    expect(page1Json.userAvatars).toBeUndefined();
    expect(page1Json.personaNames).toBeUndefined();
    expect(r2GetCalls).toBe(2);
    expect(
      db.preparedQueries.some(
        (q) => q.includes("FROM users") || q.includes("FROM personas"),
      ),
    ).toBe(false);

    const page2 = await app.fetch(
      new Request(
        "https://api.test/villages/v_arch_opt/snapshot?afterSeq=1&limit=10&includeAvatars=0",
      ),
      env,
    );
    expect(page2.status).toBe(200);
    expect(page2.headers.get("Cache-Control")).toBe("private, max-age=300");
    expect(r2GetCalls).toBe(2);

    const archiveRes = await app.fetch(
      new Request("https://api.test/villages/v_arch_opt/archive"),
      env,
    );
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.headers.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(r2GetCalls).toBe(2);
  });

  it("skips second api_tokens query on /personas and /personas/active when using api_token", async () => {
    const { env, db } = createTestEnv();
    const rawToken = `${TOKEN_PREFIX}persona_skip`;
    await seedValidToken(db, rawToken, {
      id: "tok_persona_skip",
      user_id: "u_persona_skip",
      default_persona_id: "persona-skip-01",
    });
    const personaDraft = createPersonaDraftFromVanilla({
      id: "persona-skip-01",
      name: "スキップ検証",
      nowIso: "2026-12-06T00:00:00.000Z",
    });
    if (!personaDraft.ok) {
      throw new Error(`personaDraft failed: ${personaDraft.errors.join(", ")}`);
    }
    db.personas.push({
      id: "persona-skip-01",
      owner_user_id: "u_persona_skip",
      name: "スキップ検証",
      source: personaDraft.value.source,
      schema_version: personaDraft.value.schemaVersion,
      document_json: JSON.stringify(personaDraft.value),
      visibility: "private",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    db.preparedQueries.length = 0;
    const listRes = await app.fetch(
      new Request("https://api.test/personas", {
        headers: { Authorization: `Bearer ${rawToken}` },
      }),
      env,
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { activePersonaId: string };
    expect(listJson.activePersonaId).toBe("persona-skip-01");
    expect(
      db.preparedQueries.some((q) =>
        q.includes("SELECT default_persona_id FROM api_tokens WHERE id = ?"),
      ),
    ).toBe(false);

    db.preparedQueries.length = 0;
    const activeRes = await app.fetch(
      new Request("https://api.test/personas/active", {
        headers: { Authorization: `Bearer ${rawToken}` },
      }),
      env,
    );
    expect(activeRes.status).toBe(200);
    const activeJson = (await activeRes.json()) as {
      isDefaultVanilla: boolean;
      persona: { id: string };
    };
    expect(activeJson.isDefaultVanilla).toBe(false);
    expect(activeJson.persona.id).toBe("persona-skip-01");
    expect(
      db.preparedQueries.some((q) =>
        q.includes("SELECT default_persona_id FROM api_tokens WHERE id = ?"),
      ),
    ).toBe(false);
  });

  it("returns isAdmin on GET /me based on ARCHIVE_ADMIN_DISCORD_USER_ID", async () => {
    const { env: baseEnv, db } = createTestEnv();
    const env: Env = {
      ...baseEnv,
      ARCHIVE_ADMIN_DISCORD_USER_ID: "999000111222",
    };

    const adminToken = `${TOKEN_PREFIX}me_admin`;
    const regularToken = `${TOKEN_PREFIX}me_regular`;
    const noDiscordToken = `${TOKEN_PREFIX}me_no_discord`;

    await seedValidToken(db, adminToken, {
      id: "tok_me_admin",
      user_id: "u_me_admin",
    });
    await seedValidToken(db, regularToken, {
      id: "tok_me_regular",
      user_id: "u_me_regular",
    });
    await seedValidToken(db, noDiscordToken, {
      id: "tok_me_no_discord",
      user_id: "u_me_no_discord",
    });

    const nowIso = new Date().toISOString();
    db.users.push(
      {
        id: "u_me_admin",
        discord_user_id: "999000111222",
        display_name: "Admin",
        avatar_url: null,
        role: "player",
        created_at: nowIso,
      },
      {
        id: "u_me_regular",
        discord_user_id: "111222333444",
        display_name: "Regular",
        avatar_url: null,
        role: "player",
        created_at: nowIso,
      },
      {
        id: "u_me_no_discord",
        discord_user_id: null,
        display_name: "NoDiscord",
        avatar_url: null,
        role: "player",
        created_at: nowIso,
      },
    );

    const adminRes = await app.fetch(
      new Request("https://api.test/me", {
        headers: { Authorization: `Bearer ${adminToken}` },
      }),
      env,
    );
    expect(adminRes.status).toBe(200);
    expect(await adminRes.json()).toEqual({
      user: {
        userId: "u_me_admin",
        discordUserId: "999000111222",
        displayName: "Admin",
        avatarUrl: null,
        role: "player",
        authMethod: "api_token",
        isAdmin: true,
      },
    });

    const regularRes = await app.fetch(
      new Request("https://api.test/me", {
        headers: { Authorization: `Bearer ${regularToken}` },
      }),
      env,
    );
    expect(regularRes.status).toBe(200);
    expect(await regularRes.json()).toEqual({
      user: {
        userId: "u_me_regular",
        discordUserId: "111222333444",
        displayName: "Regular",
        avatarUrl: null,
        role: "player",
        authMethod: "api_token",
        isAdmin: false,
      },
    });

    const noDiscordRes = await app.fetch(
      new Request("https://api.test/me", {
        headers: { Authorization: `Bearer ${noDiscordToken}` },
      }),
      env,
    );
    expect(noDiscordRes.status).toBe(200);
    expect(await noDiscordRes.json()).toEqual({
      user: {
        userId: "u_me_no_discord",
        discordUserId: null,
        displayName: "NoDiscord",
        avatarUrl: null,
        role: "player",
        authMethod: "api_token",
        isAdmin: false,
      },
    });
  });
});
