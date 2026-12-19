import {
  getTotalSeats,
  type PersonaId,
  type PlayerId,
  type PlayerState,
  type UserId,
  type VillageId,
  type VillageState,
} from "@molf/engine";

const D1_CACHE_TTL_MS = 60_000;

interface TtlMapCache {
  readonly key: string;
  readonly values: Record<string, string>;
  readonly fetchedAtMs: number;
}

export type VillagePlayersDelta =
  | { readonly kind: "replace_all"; readonly players: readonly PlayerState[] }
  | { readonly kind: "upsert"; readonly player: PlayerState }
  | { readonly kind: "delete"; readonly playerId: PlayerId };

export async function syncVillagePlayersDelta(
  db: D1Database,
  villageId: VillageId,
  delta: VillagePlayersDelta,
): Promise<void> {
  try {
    switch (delta.kind) {
      case "replace_all": {
        const statements: D1PreparedStatement[] = [
          db
            .prepare("DELETE FROM village_players WHERE village_id = ?")
            .bind(villageId),
          ...delta.players.map((player) =>
            db
              .prepare(
                "INSERT INTO village_players (village_id, player_id, user_id, display_name, persona_id, participant_kind) VALUES (?, ?, ?, ?, ?, ?)",
              )
              .bind(
                villageId,
                player.playerId,
                player.userId,
                player.displayName,
                player.personaId ?? null,
                player.participantKind,
              ),
          ),
        ];
        await db.batch(statements);
        return;
      }
      case "upsert": {
        const { player } = delta;
        await db
          .prepare(
            "INSERT OR REPLACE INTO village_players (village_id, player_id, user_id, display_name, persona_id, participant_kind) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .bind(
            villageId,
            player.playerId,
            player.userId,
            player.displayName,
            player.personaId ?? null,
            player.participantKind,
          )
          .run();
        return;
      }
      case "delete": {
        await db
          .prepare(
            "DELETE FROM village_players WHERE village_id = ? AND player_id = ?",
          )
          .bind(villageId, delta.playerId)
          .run();
        return;
      }
    }
  } catch {
    return;
  }
}

export async function syncD1VillageIndexBestEffort(
  db: D1Database,
  state: VillageState,
): Promise<void> {
  try {
    const maxPlayers = getTotalSeats(state.config.roleComposition);
    await db
      .prepare(
        "UPDATE villages_index SET status = ?, player_count = ?, max_players = ? WHERE id = ?",
      )
      .bind(state.status, state.players.length, maxPlayers, state.villageId)
      .run();
  } catch {
    return;
  }
}

export class VillageMetadataD1Cache {
  private avatarCache: TtlMapCache | null = null;
  private personaNameCache: TtlMapCache | null = null;

  invalidate(): void {
    this.avatarCache = null;
    this.personaNameCache = null;
  }

  async getPlayerAvatars(
    db: D1Database,
    state: VillageState,
    forceRefresh = false,
  ): Promise<Record<string, string>> {
    const userIds = [
      ...new Set(
        state.players
          .map((p) => p.userId)
          .filter((id): id is UserId => id !== null),
      ),
    ];
    if (userIds.length === 0) {
      return {};
    }
    const cacheKey = userIds.slice().sort().join(",");
    const nowMs = Date.now();
    if (
      !forceRefresh &&
      this.avatarCache !== null &&
      this.avatarCache.key === cacheKey &&
      nowMs - this.avatarCache.fetchedAtMs < D1_CACHE_TTL_MS
    ) {
      return this.avatarCache.values;
    }

    try {
      const placeholders = userIds.map(() => "?").join(", ");
      const res = await db
        .prepare(
          `SELECT id, avatar_url FROM users WHERE id IN (${placeholders})`,
        )
        .bind(...userIds)
        .all<{ readonly id: string; readonly avatar_url: string | null }>();
      const byUserId = new Map<string, string>();
      for (const row of res.results ?? []) {
        if (typeof row.avatar_url === "string" && row.avatar_url.length > 0) {
          byUserId.set(row.id, row.avatar_url);
        }
      }
      const avatars: Record<string, string> = {};
      for (const player of state.players) {
        const url =
          player.userId !== null ? byUserId.get(player.userId) : undefined;
        if (url !== undefined) {
          avatars[player.playerId] = url;
        }
      }
      this.avatarCache = {
        key: cacheKey,
        values: avatars,
        fetchedAtMs: nowMs,
      };
      return avatars;
    } catch {
      return {};
    }
  }

  async getPersonaNames(
    db: D1Database,
    state: VillageState,
  ): Promise<Record<string, string>> {
    const personaIds = [
      ...new Set(
        state.players
          .map((p) => p.personaId)
          .filter((id): id is PersonaId => id !== null),
      ),
    ];
    if (personaIds.length === 0) {
      return {};
    }
    const cacheKey = personaIds.slice().sort().join(",");
    const nowMs = Date.now();
    if (
      this.personaNameCache !== null &&
      this.personaNameCache.key === cacheKey &&
      nowMs - this.personaNameCache.fetchedAtMs < D1_CACHE_TTL_MS
    ) {
      return this.personaNameCache.values;
    }

    try {
      const placeholders = personaIds.map(() => "?").join(", ");
      const res = await db
        .prepare(`SELECT id, name FROM personas WHERE id IN (${placeholders})`)
        .bind(...personaIds)
        .all<{ readonly id: string; readonly name: string }>();
      const names: Record<string, string> = {};
      for (const row of res.results ?? []) {
        if (typeof row.id === "string" && typeof row.name === "string") {
          names[row.id] = row.name;
        }
      }
      this.personaNameCache = {
        key: cacheKey,
        values: names,
        fetchedAtMs: nowMs,
      };
      return names;
    } catch {
      return {};
    }
  }
}
