import { DurableObject } from "cloudflare:workers";
import {
  type ApiError,
  applyCommand,
  areAllAlivePlayersVoted,
  type CampId,
  type CreateVillageInput,
  createVillage,
  type EventPhase,
  type EventSeq,
  type GameEventEnvelope,
  type GamePhase,
  type PersonaId,
  type Principal,
  parseClientActionId,
  parseEventSeq,
  parsePersonaId,
  parsePlayerId,
  parseUserId,
  parseVillageId,
  projectEventsForViewer,
  projectStateForViewer,
  ROLE_IDS,
  type RoleId,
  type UserId,
  type Viewer,
  type VillageCommand,
  type VillageState,
} from "@molf/engine";
import {
  type ArchiveSummary,
  DEFAULT_EPILOGUE_DURATION_MS,
  type Env,
} from "./env";
import {
  errorCodeToHttpStatus,
  parseGameEventEnvelope,
  parseJsonUnknown,
  parseViewer,
  parseVillageStateSnapshot,
} from "./validation";

interface LoadedVillage {
  readonly state: VillageState;
  readonly epilogueDurationMs: number;
}

interface WsAttachment {
  readonly viewer: Viewer;
  readonly lastAckSeq: number;
}

type ScheduledTaskRow = {
  readonly task_id: string;
  readonly task_type: string;
  readonly expected_status: string;
  readonly expected_phase: string | null;
  readonly expected_day: number | null;
  readonly fire_at: number;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function errorResponse(error: ApiError): Response {
  return jsonResponse(error, errorCodeToHttpStatus(error.code));
}

function validationErrorResponse(message: string): Response {
  return errorResponse({
    code: "VALIDATION_ERROR",
    message,
    retryable: false,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseWsAttachment(raw: unknown): WsAttachment {
  if (isPlainObject(raw)) {
    const viewer = parseViewer(raw.viewer);
    const lastAckSeq =
      typeof raw.lastAckSeq === "number" &&
      Number.isSafeInteger(raw.lastAckSeq) &&
      raw.lastAckSeq >= 0
        ? raw.lastAckSeq
        : 0;
    if (viewer !== null) {
      return { viewer, lastAckSeq };
    }
  }
  return {
    viewer: { kind: "unauthenticated" },
    lastAckSeq: 0,
  };
}

function parsePrincipal(raw: unknown): Principal | null {
  if (!isPlainObject(raw) || typeof raw.userId !== "string") {
    return null;
  }
  const userId = parseUserId(raw.userId);
  if (userId === null) {
    return null;
  }
  if (raw.authMethod !== "discord_oauth" && raw.authMethod !== "api_token") {
    return null;
  }
  if (raw.tokenId !== undefined && typeof raw.tokenId !== "string") {
    return null;
  }
  return {
    userId,
    authMethod: raw.authMethod,
    ...(raw.tokenId !== undefined ? { tokenId: raw.tokenId } : {}),
  };
}

function parseRoleId(value: unknown): RoleId | null {
  switch (value) {
    case "villager":
    case "werewolf":
    case "madman":
    case "seer":
    case "medium":
    case "bodyguard":
      return value;
    default:
      return null;
  }
}

function parseCreateInput(raw: unknown): {
  readonly input: CreateVillageInput;
  readonly epilogueDurationMs: number;
} | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.villageId !== "string" ||
    typeof raw.creatorUserId !== "string" ||
    typeof raw.name !== "string" ||
    typeof raw.rngSeed !== "number" ||
    !Number.isFinite(raw.rngSeed) ||
    !isPlainObject(raw.roleComposition)
  ) {
    return null;
  }
  const villageId = parseVillageId(raw.villageId);
  const creatorUserId = parseUserId(raw.creatorUserId);
  if (villageId === null || creatorUserId === null) {
    return null;
  }
  const roleComposition: Record<RoleId, number> = {
    villager: 0,
    werewolf: 0,
    madman: 0,
    seer: 0,
    medium: 0,
    bodyguard: 0,
  };
  for (const role of ROLE_IDS) {
    const count = raw.roleComposition[role];
    if (
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 0
    ) {
      return null;
    }
    roleComposition[role] = count;
  }

  const epilogueDurationMs =
    typeof raw.epilogueDurationMs === "number" &&
    Number.isSafeInteger(raw.epilogueDurationMs) &&
    raw.epilogueDurationMs > 0
      ? raw.epilogueDurationMs
      : DEFAULT_EPILOGUE_DURATION_MS;

  const input: CreateVillageInput = {
    villageId,
    creatorUserId,
    name: raw.name,
    roleComposition,
    rngSeed: raw.rngSeed,
    ...(typeof raw.openVote === "boolean" ? { openVote: raw.openVote } : {}),
    ...(typeof raw.dummyDisplayName === "string"
      ? { dummyDisplayName: raw.dummyDisplayName }
      : {}),
    ...(typeof raw.dayDurationMs === "number"
      ? { dayDurationMs: raw.dayDurationMs }
      : {}),
    ...(typeof raw.voteDurationMs === "number"
      ? { voteDurationMs: raw.voteDurationMs }
      : {}),
    ...(typeof raw.nightDurationMs === "number"
      ? { nightDurationMs: raw.nightDurationMs }
      : {}),
    ...(typeof raw.speechCooldownMs === "number"
      ? { speechCooldownMs: raw.speechCooldownMs }
      : {}),
    ...(typeof raw.maxSpeechLength === "number"
      ? { maxSpeechLength: raw.maxSpeechLength }
      : {}),
    ...(typeof raw.maxDailySpeeches === "number"
      ? { maxDailySpeeches: raw.maxDailySpeeches }
      : {}),
  };

  return { input, epilogueDurationMs };
}

function parseVillageCommand(raw: unknown): VillageCommand | null {
  if (!isPlainObject(raw) || typeof raw.kind !== "string") {
    return null;
  }
  switch (raw.kind) {
    case "join_village": {
      if (
        typeof raw.clientActionId !== "string" ||
        typeof raw.displayName !== "string" ||
        (raw.participantKind !== "human" &&
          raw.participantKind !== "ai_agent" &&
          raw.participantKind !== "bot")
      ) {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      if (clientActionId === null || actor === null) {
        return null;
      }
      let personaId: PersonaId | undefined;
      if (raw.personaId !== undefined) {
        if (typeof raw.personaId !== "string") {
          return null;
        }
        const parsed = parsePersonaId(raw.personaId);
        if (parsed === null) {
          return null;
        }
        personaId = parsed;
      }
      let hopeRole: RoleId | undefined;
      if (raw.hopeRole !== undefined) {
        const parsed = parseRoleId(raw.hopeRole);
        if (parsed === null) {
          return null;
        }
        hopeRole = parsed;
      }
      return {
        kind: "join_village",
        clientActionId,
        actor,
        displayName: raw.displayName,
        participantKind: raw.participantKind,
        personaId,
        hopeRole,
      };
    }
    case "leave_village": {
      if (typeof raw.clientActionId !== "string") {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      if (clientActionId === null || actor === null) {
        return null;
      }
      return {
        kind: "leave_village",
        clientActionId,
        actor,
      };
    }
    case "start_game": {
      if (typeof raw.clientActionId !== "string") {
        return null;
      }
      if (
        raw.startedByAdmin !== undefined &&
        typeof raw.startedByAdmin !== "boolean"
      ) {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      if (clientActionId === null || actor === null) {
        return null;
      }
      return {
        kind: "start_game",
        clientActionId,
        actor,
        startedByAdmin: raw.startedByAdmin === true,
      };
    }
    case "post_speech": {
      if (
        typeof raw.clientActionId !== "string" ||
        typeof raw.content !== "string"
      ) {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      if (clientActionId === null || actor === null) {
        return null;
      }
      if (
        raw.channel !== "public" &&
        raw.channel !== "wolf" &&
        raw.channel !== "monologue" &&
        raw.channel !== "grave"
      ) {
        return null;
      }
      let replyToSeq: EventSeq | undefined;
      if (raw.replyToSeq !== undefined) {
        if (typeof raw.replyToSeq !== "number") {
          return null;
        }
        const parsed = parseEventSeq(raw.replyToSeq);
        if (parsed === null) {
          return null;
        }
        replyToSeq = parsed;
      }
      return {
        kind: "post_speech",
        clientActionId,
        actor,
        channel: raw.channel,
        content: raw.content,
        replyToSeq,
      };
    }
    case "cast_vote": {
      if (
        typeof raw.clientActionId !== "string" ||
        typeof raw.targetPlayerId !== "string"
      ) {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      const targetPlayerId = parsePlayerId(raw.targetPlayerId);
      if (
        clientActionId === null ||
        actor === null ||
        targetPlayerId === null
      ) {
        return null;
      }
      return {
        kind: "cast_vote",
        clientActionId,
        actor,
        targetPlayerId,
      };
    }
    case "submit_night_action": {
      if (
        typeof raw.clientActionId !== "string" ||
        typeof raw.targetPlayerId !== "string"
      ) {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      const targetPlayerId = parsePlayerId(raw.targetPlayerId);
      if (
        clientActionId === null ||
        actor === null ||
        targetPlayerId === null
      ) {
        return null;
      }
      if (
        raw.actionKind !== "fortune" &&
        raw.actionKind !== "guard" &&
        raw.actionKind !== "attack"
      ) {
        return null;
      }
      return {
        kind: "submit_night_action",
        clientActionId,
        actor,
        actionKind: raw.actionKind,
        targetPlayerId,
      };
    }
    case "update_village_settings": {
      if (typeof raw.clientActionId !== "string") {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      if (clientActionId === null || actor === null) {
        return null;
      }
      const parseOptionalDuration = (
        value: unknown,
      ): number | undefined | null => {
        if (value === undefined) {
          return undefined;
        }
        if (
          typeof value !== "number" ||
          !Number.isSafeInteger(value) ||
          value <= 0
        ) {
          return null;
        }
        return value;
      };
      const dayDurationMs = parseOptionalDuration(raw.dayDurationMs);
      const voteDurationMs = parseOptionalDuration(raw.voteDurationMs);
      const nightDurationMs = parseOptionalDuration(raw.nightDurationMs);
      if (
        dayDurationMs === null ||
        voteDurationMs === null ||
        nightDurationMs === null
      ) {
        return null;
      }
      if (raw.openVote !== undefined && typeof raw.openVote !== "boolean") {
        return null;
      }
      let roleComposition: Record<RoleId, number> | undefined;
      if (raw.roleComposition !== undefined) {
        if (!isPlainObject(raw.roleComposition)) {
          return null;
        }
        roleComposition = {
          villager: 0,
          werewolf: 0,
          madman: 0,
          seer: 0,
          medium: 0,
          bodyguard: 0,
        };
        for (const role of ROLE_IDS) {
          const count = raw.roleComposition[role];
          if (
            typeof count !== "number" ||
            !Number.isSafeInteger(count) ||
            count < 0
          ) {
            return null;
          }
          roleComposition[role] = count;
        }
      }
      return {
        kind: "update_village_settings",
        clientActionId,
        actor,
        dayDurationMs,
        voteDurationMs,
        nightDurationMs,
        openVote: typeof raw.openVote === "boolean" ? raw.openVote : undefined,
        roleComposition,
      };
    }
    default:
      return null;
  }
}

export class VillageDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ensureTables();
  }

  private ensureTables(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS village_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        snapshot_json TEXT NOT NULL,
        epilogue_duration_ms INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY,
        envelope_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS scheduled_tasks (
        task_id TEXT PRIMARY KEY,
        task_type TEXT NOT NULL,
        expected_status TEXT NOT NULL,
        expected_phase TEXT,
        expected_day INTEGER,
        fire_at INTEGER NOT NULL,
        status TEXT NOT NULL
      );
    `);
  }

  private loadVillageState(): LoadedVillage | null {
    this.ensureTables();
    const stateRows = this.ctx.storage.sql
      .exec<{ snapshot_json: string; epilogue_duration_ms: number }>(
        "SELECT snapshot_json, epilogue_duration_ms FROM village_state WHERE id = 1",
      )
      .toArray();
    const stateRow = stateRows[0];
    if (stateRow === undefined) {
      return null;
    }

    const eventRows = this.ctx.storage.sql
      .exec<{ envelope_json: string }>(
        "SELECT envelope_json FROM events ORDER BY seq ASC",
      )
      .toArray();

    const events: GameEventEnvelope[] = [];
    for (const row of eventRows) {
      const parsed = parseGameEventEnvelope(
        parseJsonUnknown(row.envelope_json),
      );
      if (parsed === null) {
        throw new Error("Corrupted event envelope in DO SQLite");
      }
      events.push(parsed);
    }

    const state = parseVillageStateSnapshot(
      parseJsonUnknown(stateRow.snapshot_json),
      events,
    );
    if (state === null) {
      throw new Error("Corrupted village snapshot in DO SQLite");
    }

    return {
      state,
      epilogueDurationMs: stateRow.epilogue_duration_ms,
    };
  }

  private persistTransition(
    nextState: VillageState,
    emittedEvents: readonly GameEventEnvelope[],
    epilogueDurationMs: number,
    nowMs: number,
    scheduleOps?: () => void,
  ): void {
    const snapshotWithoutEvents: VillageState = {
      ...nextState,
      events: [],
    };
    const snapshotJson = JSON.stringify(snapshotWithoutEvents);
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(
        `INSERT INTO village_state (id, snapshot_json, epilogue_duration_ms, updated_at)
         VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           snapshot_json = excluded.snapshot_json,
           epilogue_duration_ms = excluded.epilogue_duration_ms,
           updated_at = excluded.updated_at`,
        snapshotJson,
        epilogueDurationMs,
        nowMs,
      );
      for (const envelope of emittedEvents) {
        this.ctx.storage.sql.exec(
          "INSERT INTO events (seq, envelope_json) VALUES (?, ?)",
          envelope.seq,
          JSON.stringify(envelope),
        );
      }
      if (scheduleOps !== undefined) {
        scheduleOps();
      }
    });
  }

  private scheduleTasksForTransition(
    prevStatus: VillageState["status"],
    nextState: VillageState,
    emittedEvents: readonly GameEventEnvelope[],
    epilogueDurationMs: number,
    nowMs: number,
  ): void {
    const hasPhaseTransition = emittedEvents.some(
      (e) =>
        e.payload.kind === "game_started" || e.payload.kind === "phase_changed",
    );
    if (
      hasPhaseTransition &&
      nextState.status === "playing" &&
      nextState.phaseEndsAtMs !== null
    ) {
      this.ctx.storage.sql.exec(
        "UPDATE scheduled_tasks SET status = 'cancelled' WHERE task_type = 'phase_deadline' AND status = 'pending'",
      );
      const taskId = `phase_deadline:${nextState.phase}:${nextState.dayNumber}:${nextState.phaseEndsAtMs}`;
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO scheduled_tasks (
           task_id, task_type, expected_status, expected_phase, expected_day, fire_at, status
         ) VALUES (?, 'phase_deadline', 'playing', ?, ?, ?, 'pending')`,
        taskId,
        nextState.phase,
        nextState.dayNumber,
        nextState.phaseEndsAtMs,
      );
    }

    if (prevStatus !== "epilogue" && nextState.status === "epilogue") {
      this.ctx.storage.sql.exec(
        "UPDATE scheduled_tasks SET status = 'cancelled' WHERE task_type = 'phase_deadline' AND status = 'pending'",
      );
      const taskId = `epilogue_archive:${nextState.villageId}`;
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO scheduled_tasks (
           task_id, task_type, expected_status, expected_phase, expected_day, fire_at, status
         ) VALUES (?, 'epilogue_archive', 'epilogue', NULL, NULL, ?, 'pending')`,
        taskId,
        nowMs + epilogueDurationMs,
      );
    }
  }

  private async syncNextAlarm(): Promise<void> {
    const row = this.ctx.storage.sql
      .exec<{ min_fire: number | null }>(
        "SELECT MIN(fire_at) AS min_fire FROM scheduled_tasks WHERE status = 'pending'",
      )
      .one();
    if (row.min_fire !== null) {
      await this.ctx.storage.setAlarm(row.min_fire);
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  private async loadPlayerAvatars(
    state: VillageState,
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
    try {
      const placeholders = userIds.map(() => "?").join(", ");
      const res = await this.env.DB.prepare(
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
      return avatars;
    } catch {
      return {};
    }
  }

  private async broadcastEvents(
    emittedEvents: readonly GameEventEnvelope[],
    nextState: VillageState,
  ): Promise<void> {
    if (emittedEvents.length === 0) {
      return;
    }
    const latestSeq = nextState.nextSeq - 1;
    const userAvatars = await this.loadPlayerAvatars(nextState);
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = parseWsAttachment(ws.deserializeAttachment());
      const visible = projectEventsForViewer(
        emittedEvents,
        attachment.viewer,
        nextState,
      );
      if (visible.length === 0) {
        continue;
      }
      try {
        ws.send(
          JSON.stringify({
            type: "events",
            events: visible,
            latestSeq,
            userAvatars,
            trustedSystemState: projectStateForViewer(
              nextState,
              attachment.viewer,
            ),
          }),
        );
      } catch {}
    }
  }

  private async syncVillagePlayersBestEffort(
    state: VillageState,
  ): Promise<void> {
    try {
      await this.env.DB.prepare(
        "DELETE FROM village_players WHERE village_id = ?",
      )
        .bind(state.villageId)
        .run();
      for (const player of state.players) {
        await this.env.DB.prepare(
          "INSERT INTO village_players (village_id, player_id, user_id, display_name, persona_id, participant_kind) VALUES (?, ?, ?, ?, ?, ?)",
        )
          .bind(
            state.villageId,
            player.playerId,
            player.userId,
            player.displayName,
            player.personaId ?? null,
            player.participantKind,
          )
          .run();
      }
    } catch {
      return;
    }
  }

  private async syncD1VillageIndexBestEffort(
    state: VillageState,
  ): Promise<void> {
    try {
      const maxPlayers = Object.values(state.config.roleComposition).reduce(
        (sum, count) => sum + count,
        0,
      );
      await this.env.DB.prepare(
        "UPDATE villages_index SET status = ?, player_count = ?, max_players = ? WHERE id = ?",
      )
        .bind(state.status, state.players.length, maxPlayers, state.villageId)
        .run();
    } catch {
      return;
    }
  }

  private buildArchiveSummary(
    state: VillageState,
    archivedAt: string,
  ): ArchiveSummary {
    let winner: CampId | null = null;
    let winReason: string | null = null;
    let createdAt = archivedAt;
    let startedAt: string | null = null;
    let endedAt: string | null = null;

    for (const envelope of state.events) {
      if (envelope.payload.kind === "village_created") {
        createdAt = envelope.occurredAt;
      } else if (envelope.payload.kind === "game_started") {
        startedAt = envelope.occurredAt;
      } else if (envelope.payload.kind === "game_ended") {
        winner = envelope.payload.winner;
        winReason = envelope.payload.reason;
        endedAt = envelope.occurredAt;
      }
    }

    return {
      villageId: state.villageId,
      creatorUserId: state.creatorUserId,
      config: state.config,
      status: state.status,
      phase: state.phase,
      dayNumber: state.dayNumber,
      winner,
      winReason,
      players: state.players.map((p) => ({
        playerId: p.playerId,
        userId: p.userId,
        personaId: p.personaId,
        displayName: p.displayName,
        participantKind: p.participantKind,
        isDummy: p.isDummy,
        alive: p.alive,
        role: p.role,
        hopeRole: p.hopeRole,
      })),
      dailyHistory: state.dailyHistory,
      eventCount: state.events.length,
      lastSeq: state.nextSeq - 1,
      createdAt,
      startedAt,
      endedAt,
      archivedAt,
    };
  }

  private async archiveVillage(nowMs: number): Promise<
    | {
        readonly ok: true;
        readonly status: "archived" | "abandoned";
        readonly r2Prefix: string | null;
      }
    | { readonly ok: false; readonly error: ApiError }
  > {
    const loaded = this.loadVillageState();
    if (loaded === null) {
      return {
        ok: false,
        error: {
          code: "NOT_FOUND",
          message: "Village not found",
          retryable: false,
        },
      };
    }

    let archivedState = loaded.state;
    if (archivedState.status === "epilogue") {
      const closeResult = applyCommand(
        archivedState,
        { kind: "close_epilogue" },
        nowMs,
      );
      if (!closeResult.ok) {
        return { ok: false, error: closeResult.error };
      }
      archivedState = closeResult.state;
      this.persistTransition(
        archivedState,
        closeResult.emittedEvents,
        loaded.epilogueDurationMs,
        nowMs,
        () => {
          this.ctx.storage.sql.exec(
            "UPDATE scheduled_tasks SET status = 'cancelled' WHERE status = 'pending'",
          );
        },
      );
      if (closeResult.emittedEvents.length > 0) {
        await this.broadcastEvents(closeResult.emittedEvents, archivedState);
      }
    } else if (
      archivedState.status !== "archived" &&
      archivedState.status !== "abandoned"
    ) {
      // 管理者アーカイブでは募集中・進行中の村も閉じて保存する
      const abandonResult = applyCommand(
        archivedState,
        {
          kind: "abandon_village",
          actor: "system",
          reason: "creator_disbanded",
        },
        nowMs,
      );
      if (!abandonResult.ok) {
        return { ok: false, error: abandonResult.error };
      }
      archivedState = abandonResult.state;
      this.persistTransition(
        archivedState,
        abandonResult.emittedEvents,
        loaded.epilogueDurationMs,
        nowMs,
        () => {
          this.ctx.storage.sql.exec(
            "UPDATE scheduled_tasks SET status = 'cancelled' WHERE status = 'pending'",
          );
        },
      );
      if (abandonResult.emittedEvents.length > 0) {
        await this.broadcastEvents(abandonResult.emittedEvents, archivedState);
      }
    }

    if (this.env.ARCHIVES === undefined) {
      // R2未設定環境ではDO内の状態を残して閉じる（読み取りはDO経由になる）
      const closedAt = new Date(nowMs).toISOString();
      await this.env.DB.prepare(
        "UPDATE villages_index SET status = 'abandoned', player_count = ?, archived_at = ? WHERE id = ?",
      )
        .bind(archivedState.players.length, closedAt, archivedState.villageId)
        .run();
      return { ok: true, status: "abandoned", r2Prefix: null };
    }

    const finalStatus: "archived" | "abandoned" =
      archivedState.status === "archived" ? "archived" : "abandoned";
    const r2Prefix = `archives/${archivedState.villageId}`;
    const archivedAt = new Date(nowMs).toISOString();
    const jsonl =
      archivedState.events.map((e) => JSON.stringify(e)).join("\n") +
      (archivedState.events.length > 0 ? "\n" : "");
    const summary = this.buildArchiveSummary(archivedState, archivedAt);

    await this.env.ARCHIVES.put(`${r2Prefix}/events.jsonl`, jsonl, {
      httpMetadata: { contentType: "application/x-ndjson" },
    });
    await this.env.ARCHIVES.put(
      `${r2Prefix}/summary.json`,
      JSON.stringify(summary),
      {
        httpMetadata: { contentType: "application/json" },
      },
    );

    await this.env.DB.prepare(
      "UPDATE villages_index SET status = ?, player_count = ?, r2_prefix = ?, archived_at = ? WHERE id = ?",
    )
      .bind(
        finalStatus,
        archivedState.players.length,
        r2Prefix,
        archivedAt,
        archivedState.villageId,
      )
      .run();

    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(
          JSON.stringify({
            type: "archived",
            villageId: archivedState.villageId,
            archivedAt,
          }),
        );
        ws.close(1000, "Village archived");
      } catch {}
    }

    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();

    return { ok: true, status: finalStatus, r2Prefix };
  }

  override async alarm(): Promise<void> {
    const nowMs = Date.now();
    const loaded = this.loadVillageState();
    if (loaded === null) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const dueTasks = this.ctx.storage.sql
      .exec<ScheduledTaskRow>(
        `SELECT task_id, task_type, expected_status, expected_phase, expected_day, fire_at
         FROM scheduled_tasks
         WHERE status = 'pending' AND fire_at <= ?
         ORDER BY fire_at ASC`,
        nowMs,
      )
      .toArray();

    let currentState = loaded.state;
    const epilogueDurationMs = loaded.epilogueDurationMs;
    let stateChanged = false;
    let shouldArchive = false;

    for (const task of dueTasks) {
      if (task.task_type === "phase_deadline") {
        const currentPhase: GamePhase | null =
          currentState.phase === "night" ||
          currentState.phase === "day" ||
          currentState.phase === "vote"
            ? currentState.phase
            : null;
        if (
          currentState.status !== "playing" ||
          currentPhase === null ||
          task.expected_status !== "playing" ||
          task.expected_phase !== currentPhase ||
          task.expected_day !== currentState.dayNumber
        ) {
          this.ctx.storage.sql.exec(
            "UPDATE scheduled_tasks SET status = 'cancelled' WHERE task_id = ?",
            task.task_id,
          );
          continue;
        }

        const result = applyCommand(
          currentState,
          {
            kind: "advance_phase",
            expectedPhase: currentPhase,
            expectedDayNumber: currentState.dayNumber,
          },
          nowMs,
        );
        if (!result.ok) {
          this.ctx.storage.sql.exec(
            "UPDATE scheduled_tasks SET status = 'cancelled' WHERE task_id = ?",
            task.task_id,
          );
          continue;
        }

        const prevStatus = currentState.status;
        this.persistTransition(
          result.state,
          result.emittedEvents,
          epilogueDurationMs,
          nowMs,
          () => {
            this.ctx.storage.sql.exec(
              "UPDATE scheduled_tasks SET status = 'completed' WHERE task_id = ?",
              task.task_id,
            );
            this.scheduleTasksForTransition(
              prevStatus,
              result.state,
              result.emittedEvents,
              epilogueDurationMs,
              nowMs,
            );
          },
        );
        currentState = result.state;
        stateChanged = true;
        await this.broadcastEvents(result.emittedEvents, currentState);
        continue;
      }

      if (task.task_type === "epilogue_archive") {
        if (
          currentState.status !== "epilogue" ||
          task.expected_status !== "epilogue"
        ) {
          this.ctx.storage.sql.exec(
            "UPDATE scheduled_tasks SET status = 'cancelled' WHERE task_id = ?",
            task.task_id,
          );
          continue;
        }
        shouldArchive = true;
        continue;
      }

      this.ctx.storage.sql.exec(
        "UPDATE scheduled_tasks SET status = 'cancelled' WHERE task_id = ?",
        task.task_id,
      );
    }

    if (stateChanged) {
      await this.syncD1VillageIndexBestEffort(currentState);
      await this.syncVillagePlayersBestEffort(currentState);
    }

    if (shouldArchive) {
      const archived = await this.archiveVillage(nowMs);
      if (archived.ok) {
        return;
      }
    }

    await this.syncNextAlarm();
  }

  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message !== "string") {
      return;
    }
    let parsed: unknown;
    try {
      parsed = parseJsonUnknown(message);
    } catch {
      return;
    }
    if (!isPlainObject(parsed) || typeof parsed.type !== "string") {
      return;
    }
    if (parsed.type === "ping") {
      ws.send(JSON.stringify({ type: "pong" }));
      return;
    }
    if (
      parsed.type === "ack" &&
      typeof parsed.seq === "number" &&
      Number.isSafeInteger(parsed.seq) &&
      parsed.seq >= 0
    ) {
      const current = parseWsAttachment(ws.deserializeAttachment());
      ws.serializeAttachment({
        viewer: current.viewer,
        lastAckSeq: Math.max(current.lastAckSeq, parsed.seq),
      });
    }
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      return;
    }
  }

  override async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    try {
      ws.close(1011, "WebSocket error");
    } catch {
      return;
    }
  }

  private readViewerHeader(request: Request): Viewer {
    const rawHeader = request.headers.get("X-Molf-Viewer");
    if (rawHeader === null) {
      return { kind: "unauthenticated" };
    }
    try {
      return (
        parseViewer(parseJsonUnknown(rawHeader)) ?? { kind: "unauthenticated" }
      );
    } catch {
      return { kind: "unauthenticated" };
    }
  }

  private async handleInternalCreate(request: Request): Promise<Response> {
    let rawBody: unknown;
    try {
      rawBody = parseJsonUnknown(await request.text());
    } catch {
      return validationErrorResponse("Invalid JSON body");
    }

    const parsed = parseCreateInput(rawBody);
    if (parsed === null) {
      return validationErrorResponse("Invalid create village payload");
    }

    if (this.loadVillageState() !== null) {
      return errorResponse({
        code: "CONFLICT_ACTION",
        message: "Village already exists",
        retryable: false,
      });
    }

    const nowMs = Date.now();
    const result = createVillage(parsed.input, nowMs);
    if (!result.ok) {
      return errorResponse(result.error);
    }

    this.persistTransition(
      result.state,
      result.emittedEvents,
      parsed.epilogueDurationMs,
      nowMs,
    );
    await this.syncVillagePlayersBestEffort(result.state);

    const creatorViewer: Viewer = {
      kind: "user",
      userId: parsed.input.creatorUserId,
    };
    const maxPlayers = Object.values(
      result.state.config.roleComposition,
    ).reduce((sum, count) => sum + count, 0);

    return jsonResponse(
      {
        villageId: result.state.villageId,
        status: result.state.status,
        playerCount: result.state.players.length,
        maxPlayers,
        seq: result.state.nextSeq - 1,
        trustedSystemState: projectStateForViewer(result.state, creatorViewer),
        events: projectEventsForViewer(
          result.emittedEvents,
          creatorViewer,
          result.state,
        ),
      },
      201,
    );
  }

  private async handleInternalCommand(request: Request): Promise<Response> {
    let rawBody: unknown;
    try {
      rawBody = parseJsonUnknown(await request.text());
    } catch {
      return validationErrorResponse("Invalid JSON body");
    }
    if (!isPlainObject(rawBody)) {
      return validationErrorResponse("Request body must be an object");
    }

    const command = parseVillageCommand(rawBody.command);
    const viewer = parseViewer(rawBody.viewer);
    if (command === null || viewer === null) {
      return validationErrorResponse("Invalid internal command payload");
    }

    const loaded = this.loadVillageState();
    if (loaded === null) {
      return errorResponse({
        code: "NOT_FOUND",
        message: "Village not found",
        retryable: false,
      });
    }

    const nowMs = Date.now();
    const result = applyCommand(loaded.state, command, nowMs);
    if (!result.ok) {
      return errorResponse(result.error);
    }

    if (result.deduplicated) {
      return jsonResponse({
        deduplicated: true,
        status: result.state.status,
        phase: result.state.phase,
        dayNumber: result.state.dayNumber,
        phaseEndsAt:
          result.state.phaseEndsAtMs !== null
            ? new Date(result.state.phaseEndsAtMs).toISOString()
            : null,
        playerCount: result.state.players.length,
        emittedEvents: projectEventsForViewer(
          result.emittedEvents,
          viewer,
          result.state,
        ),
        trustedSystemState: projectStateForViewer(result.state, viewer),
      });
    }

    let finalState = result.state;
    let allEmitted: readonly GameEventEnvelope[] = result.emittedEvents;

    if (command.kind === "cast_vote" && areAllAlivePlayersVoted(finalState)) {
      const advanceResult = applyCommand(
        finalState,
        {
          kind: "advance_phase",
          expectedPhase: "vote",
          expectedDayNumber: finalState.dayNumber,
        },
        nowMs,
      );
      if (advanceResult.ok) {
        finalState = advanceResult.state;
        allEmitted = [...allEmitted, ...advanceResult.emittedEvents];
      }
    }

    this.persistTransition(
      finalState,
      allEmitted,
      loaded.epilogueDurationMs,
      nowMs,
      () => {
        this.scheduleTasksForTransition(
          loaded.state.status,
          finalState,
          allEmitted,
          loaded.epilogueDurationMs,
          nowMs,
        );
      },
    );

    await this.syncNextAlarm();
    await this.syncVillagePlayersBestEffort(finalState);
    await this.broadcastEvents(allEmitted, finalState);

    return jsonResponse({
      deduplicated: false,
      status: finalState.status,
      phase: finalState.phase,
      dayNumber: finalState.dayNumber,
      phaseEndsAt:
        finalState.phaseEndsAtMs !== null
          ? new Date(finalState.phaseEndsAtMs).toISOString()
          : null,
      playerCount: finalState.players.length,
      emittedEvents: projectEventsForViewer(allEmitted, viewer, finalState),
      trustedSystemState: projectStateForViewer(finalState, viewer),
    });
  }

  private async handleInternalSnapshot(
    request: Request,
    url: URL,
  ): Promise<Response> {
    const loaded = this.loadVillageState();
    if (loaded === null) {
      return errorResponse({
        code: "NOT_FOUND",
        message: "Village not found",
        retryable: false,
      });
    }
    const viewer = this.readViewerHeader(request);
    const afterSeqParam = url.searchParams.get("afterSeq");
    const limitParam = url.searchParams.get("limit");
    const afterSeq =
      afterSeqParam !== null && /^\d+$/.test(afterSeqParam)
        ? Number(afterSeqParam)
        : 0;
    const limit =
      limitParam !== null && /^\d+$/.test(limitParam)
        ? Math.min(Math.max(Number(limitParam), 1), 50)
        : 50;

    const filtered = loaded.state.events.filter((e) => e.seq > afterSeq);
    const sliced = filtered.slice(0, limit);
    const lastSliced = sliced[sliced.length - 1];
    return jsonResponse({
      latestSeq: loaded.state.nextSeq - 1,
      hasMoreEvents: filtered.length > limit,
      nextAfterSeq: lastSliced !== undefined ? lastSliced.seq : afterSeq,
      trustedSystemState: projectStateForViewer(loaded.state, viewer),
      events: projectEventsForViewer(sliced, viewer, loaded.state),
      userAvatars: await this.loadPlayerAvatars(loaded.state),
    });
  }

  private async handleInternalEvents(
    request: Request,
    url: URL,
  ): Promise<Response> {
    const loaded = this.loadVillageState();
    if (loaded === null) {
      return errorResponse({
        code: "NOT_FOUND",
        message: "Village not found",
        retryable: false,
      });
    }
    const viewer = this.readViewerHeader(request);
    const afterSeqParam = url.searchParams.get("afterSeq");
    const limitParam = url.searchParams.get("limit");
    const afterSeq =
      afterSeqParam !== null && /^\d+$/.test(afterSeqParam)
        ? Number(afterSeqParam)
        : 0;
    const limit =
      limitParam !== null && /^\d+$/.test(limitParam)
        ? Math.min(Math.max(Number(limitParam), 1), 50)
        : 50;

    const filtered = loaded.state.events.filter((e) => e.seq > afterSeq);
    const sliced = filtered.slice(0, limit);
    const lastSliced = sliced[sliced.length - 1];
    return jsonResponse({
      latestSeq: loaded.state.nextSeq - 1,
      hasMoreEvents: filtered.length > limit,
      nextAfterSeq: lastSliced !== undefined ? lastSliced.seq : afterSeq,
      trustedSystemState: projectStateForViewer(loaded.state, viewer),
      events: projectEventsForViewer(sliced, viewer, loaded.state),
      userAvatars: await this.loadPlayerAvatars(loaded.state),
    });
  }

  private async handleInternalWs(
    request: Request,
    url: URL,
  ): Promise<Response> {
    const upgradeHeader = request.headers.get("Upgrade");
    if (upgradeHeader?.toLowerCase() !== "websocket") {
      return jsonResponse(
        {
          code: "VALIDATION_ERROR",
          message: "WebSocket upgrade required",
          retryable: false,
        },
        426,
      );
    }

    const viewer = this.readViewerHeader(request);
    const afterSeqParam = url.searchParams.get("afterSeq");
    const afterSeq =
      afterSeqParam !== null && /^\d+$/.test(afterSeqParam)
        ? Number(afterSeqParam)
        : 0;

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      viewer,
      lastAckSeq: afterSeq,
    });

    const loaded = this.loadVillageState();
    if (loaded !== null) {
      const delta = loaded.state.events.filter((e) => e.seq > afterSeq);
      const visibleEvents = projectEventsForViewer(delta, viewer, loaded.state);
      server.send(
        JSON.stringify({
          type: "events",
          events: visibleEvents,
          latestSeq: loaded.state.nextSeq - 1,
          userAvatars: await this.loadPlayerAvatars(loaded.state),
          trustedSystemState: projectStateForViewer(loaded.state, viewer),
        }),
      );
    }

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  private async handleInternalSystemMessage(
    request: Request,
  ): Promise<Response> {
    let rawBody: unknown;
    try {
      rawBody = parseJsonUnknown(await request.text());
    } catch {
      return validationErrorResponse("Invalid JSON body");
    }
    if (!isPlainObject(rawBody)) {
      return validationErrorResponse("Request body must be an object");
    }
    const { messageId, title, body, expiresAt } = rawBody;
    if (
      typeof messageId !== "string" ||
      messageId.length === 0 ||
      messageId.length > 128 ||
      typeof title !== "string" ||
      title.length === 0 ||
      title.length > 200 ||
      typeof body !== "string" ||
      body.length === 0 ||
      body.length > 4000 ||
      !(
        expiresAt === null ||
        expiresAt === undefined ||
        typeof expiresAt === "string"
      )
    ) {
      return validationErrorResponse("Invalid system message payload");
    }
    const expiresAtValue = typeof expiresAt === "string" ? expiresAt : null;
    if (expiresAtValue !== null && Number.isNaN(Date.parse(expiresAtValue))) {
      return validationErrorResponse("Invalid expiresAt");
    }

    const loaded = this.loadVillageState();
    if (loaded === null) {
      return errorResponse({
        code: "NOT_FOUND",
        message: "Village not found",
        retryable: false,
      });
    }
    const state = loaded.state;
    const seq = parseEventSeq(state.nextSeq);
    if (seq === null) {
      return validationErrorResponse("Invalid village state");
    }
    const phase: EventPhase =
      state.status === "recruiting"
        ? "recruiting"
        : state.status === "epilogue" || state.status === "archived"
          ? "epilogue"
          : state.phase;
    const nowMs = Date.now();
    const envelope: GameEventEnvelope = {
      seq,
      villageId: state.villageId,
      occurredAt: new Date(nowMs).toISOString(),
      phase,
      dayNumber: state.dayNumber,
      visibility: { kind: "public" },
      payload: {
        kind: "system_message",
        messageId,
        title,
        body,
        expiresAt: expiresAtValue,
      },
    };
    const nextState: VillageState = {
      ...state,
      nextSeq: state.nextSeq + 1,
      events: [...state.events, envelope],
    };
    this.persistTransition(
      nextState,
      [envelope],
      loaded.epilogueDurationMs,
      nowMs,
    );
    await this.broadcastEvents([envelope], nextState);
    return jsonResponse({
      ok: true,
      seq: envelope.seq,
      villageId: state.villageId,
    });
  }

  private async handleInternalArchive(): Promise<Response> {
    const result = await this.archiveVillage(Date.now());
    if (!result.ok) {
      return errorResponse(result.error);
    }
    return jsonResponse({
      ok: true,
      status: result.status,
      r2Prefix: result.r2Prefix,
    });
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/internal/create") {
      return this.handleInternalCreate(request);
    }
    if (request.method === "POST" && url.pathname === "/internal/command") {
      return this.handleInternalCommand(request);
    }
    if (request.method === "GET" && url.pathname === "/internal/snapshot") {
      return this.handleInternalSnapshot(request, url);
    }
    if (request.method === "GET" && url.pathname === "/internal/events") {
      return this.handleInternalEvents(request, url);
    }
    if (request.method === "GET" && url.pathname === "/internal/ws") {
      return this.handleInternalWs(request, url);
    }
    if (request.method === "POST" && url.pathname === "/internal/archive") {
      return this.handleInternalArchive();
    }
    if (
      request.method === "POST" &&
      url.pathname === "/internal/system-message"
    ) {
      return this.handleInternalSystemMessage(request);
    }
    return errorResponse({
      code: "NOT_FOUND",
      message: "Internal route not found",
      retryable: false,
    });
  }
}
