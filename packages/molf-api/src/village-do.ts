import { DurableObject } from "cloudflare:workers";
import {
  type AbilityHistoryRecord,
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
  getActionCacheKey,
  type LatestVoteTally,
  type PersonaId,
  type Principal,
  type ProcessedActionRecord,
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
  MAX_EVENTS_LIMIT,
  parseGameEventEnvelope,
  parseJsonUnknown,
  parseViewer,
  parseVillageStateSnapshot,
} from "./validation";

const RECENT_EVENTS_MAX = 128;
const AVATAR_CACHE_TTL_MS = 60_000;

interface LoadedVillage {
  readonly state: VillageState;
  readonly epilogueDurationMs: number;
}

type WsConnectionMode = "ui" | "wait";

interface WsAttachment {
  readonly viewer: Viewer;
  readonly lastAckSeq: number;
  readonly mode: WsConnectionMode;
}

type ScheduledTaskRow = {
  readonly task_id: string;
  readonly task_type: string;
  readonly expected_status: string;
  readonly expected_phase: string | null;
  readonly expected_day: number | null;
  readonly fire_at: number;
};

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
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
    const mode: WsConnectionMode = raw.mode === "wait" ? "wait" : "ui";
    if (viewer !== null) {
      return { viewer, lastAckSeq, mode };
    }
  }
  return {
    viewer: { kind: "unauthenticated" },
    lastAckSeq: 0,
    mode: "ui",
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

function parseProcessedActionRow(
  raw: { fingerprint: string; emitted_events_json: string } | undefined,
): ProcessedActionRecord | null {
  if (raw === undefined) {
    return null;
  }
  const parsed = parseJsonUnknown(raw.emitted_events_json);
  if (!Array.isArray(parsed)) {
    return null;
  }
  const emittedEvents: GameEventEnvelope[] = [];
  for (const item of parsed) {
    const env = parseGameEventEnvelope(item);
    if (env === null) {
      return null;
    }
    emittedEvents.push(env);
  }
  return {
    fingerprint: raw.fingerprint,
    emittedEvents,
  };
}

function reconstructLegacyAggregates(
  state: VillageState,
  events: readonly GameEventEnvelope[],
): {
  readonly abilityRecords: readonly AbilityHistoryRecord[];
  readonly latestVoteTally?: LatestVoteTally | undefined;
} {
  const abilityRecords: AbilityHistoryRecord[] = [];
  let latestVoteTally: LatestVoteTally | undefined;
  for (const envelope of events) {
    const payload = envelope.payload;
    if (payload.kind === "fortune_result") {
      abilityRecords.push({
        dayNumber: envelope.dayNumber,
        actorPlayerId: payload.seerPlayerId,
        kind: "fortune",
        targetPlayerId: payload.targetPlayerId,
        result: payload.result,
      });
    } else if (payload.kind === "medium_result") {
      abilityRecords.push({
        dayNumber: envelope.dayNumber,
        actorPlayerId: payload.mediumPlayerId,
        kind: "medium",
        targetPlayerId: payload.executedPlayerId,
        result: payload.result,
      });
    } else if (payload.kind === "guard_submitted") {
      abilityRecords.push({
        dayNumber: envelope.dayNumber,
        actorPlayerId: payload.bodyguardPlayerId,
        kind: "guard",
        targetPlayerId: payload.targetPlayerId,
      });
    } else if (
      payload.kind === "vote_tallied" &&
      state.status === "playing" &&
      state.phase === "night" &&
      envelope.dayNumber === state.dayNumber
    ) {
      latestVoteTally = {
        dayNumber: envelope.dayNumber,
        counts: payload.counts,
        ballots: payload.ballots,
      };
    }
  }
  return { abilityRecords, latestVoteTally };
}

export class VillageDO extends DurableObject<Env> {
  private tablesEnsured = false;
  private cachedVillage: LoadedVillage | null = null;
  private recentEvents: GameEventEnvelope[] = [];
  private avatarCache: {
    readonly key: string;
    readonly avatars: Record<string, string>;
    readonly fetchedAtMs: number;
  } | null = null;
  private personaNameCache: {
    readonly key: string;
    readonly names: Record<string, string>;
    readonly fetchedAtMs: number;
  } | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ensureTables();
    if (
      typeof WebSocketRequestResponsePair === "function" &&
      typeof this.ctx.setWebSocketAutoResponse === "function"
    ) {
      this.ctx.setWebSocketAutoResponse(
        new WebSocketRequestResponsePair(
          JSON.stringify({ type: "ping" }),
          JSON.stringify({ type: "pong" }),
        ),
      );
    }
  }

  private invalidateCaches(): void {
    this.cachedVillage = null;
    this.recentEvents = [];
    this.avatarCache = null;
    this.personaNameCache = null;
  }

  private ensureTables(): void {
    if (this.tablesEnsured) {
      return;
    }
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
      CREATE TABLE IF NOT EXISTS processed_actions (
        action_key TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        emitted_events_json TEXT NOT NULL
      );
    `);
    this.tablesEnsured = true;
  }

  private loadAllEventsFromSql(): readonly GameEventEnvelope[] {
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
    return events;
  }

  private loadVillageMeta(): LoadedVillage | null {
    if (this.cachedVillage !== null) {
      return this.cachedVillage;
    }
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

    const parsed = parseVillageStateSnapshot(
      parseJsonUnknown(stateRow.snapshot_json),
      [],
    );
    if (parsed === null) {
      throw new Error("Corrupted village snapshot in DO SQLite");
    }

    let metaState: VillageState = parsed;
    const legacyActionEntries = Object.entries(parsed.processedActions);
    if (parsed.abilityRecords === undefined || legacyActionEntries.length > 0) {
      const allEvents = this.loadAllEventsFromSql();
      const aggregates =
        parsed.abilityRecords === undefined
          ? reconstructLegacyAggregates(parsed, allEvents)
          : {
              abilityRecords: parsed.abilityRecords,
              latestVoteTally: parsed.latestVoteTally,
            };
      metaState = {
        ...parsed,
        events: [],
        processedActions: {},
        abilityRecords: aggregates.abilityRecords,
        ...(aggregates.latestVoteTally !== undefined
          ? { latestVoteTally: aggregates.latestVoteTally }
          : {}),
      };
      const snapshotJson = JSON.stringify(metaState);
      this.ctx.storage.transactionSync(() => {
        for (const [actionKey, record] of legacyActionEntries) {
          this.ctx.storage.sql.exec(
            `INSERT OR REPLACE INTO processed_actions (action_key, fingerprint, emitted_events_json)
             VALUES (?, ?, ?)`,
            actionKey,
            record.fingerprint,
            JSON.stringify(record.emittedEvents),
          );
        }
        this.ctx.storage.sql.exec(
          "UPDATE village_state SET snapshot_json = ? WHERE id = 1",
          snapshotJson,
        );
      });
      this.recentEvents = allEvents.slice(-RECENT_EVENTS_MAX);
    }

    const loaded: LoadedVillage = {
      state: metaState,
      epilogueDurationMs: stateRow.epilogue_duration_ms,
    };
    this.cachedVillage = loaded;
    return loaded;
  }

  private appendRecentEvents(
    emittedEvents: readonly GameEventEnvelope[],
  ): void {
    if (emittedEvents.length === 0) {
      return;
    }
    const firstEmitted = emittedEvents[0];
    if (firstEmitted === undefined) {
      return;
    }
    const lastRecent = this.recentEvents[this.recentEvents.length - 1];
    if (lastRecent === undefined) {
      if (firstEmitted.seq === 1) {
        this.recentEvents = emittedEvents.slice(-RECENT_EVENTS_MAX);
      }
      return;
    }
    if (lastRecent.seq + 1 === firstEmitted.seq) {
      const merged = [...this.recentEvents, ...emittedEvents];
      this.recentEvents =
        merged.length > RECENT_EVENTS_MAX
          ? merged.slice(-RECENT_EVENTS_MAX)
          : merged;
      return;
    }
    this.recentEvents = [];
  }

  private loadEventsAfter(
    afterSeq: number,
    limit: number,
    latestSeq: number,
  ): {
    readonly events: readonly GameEventEnvelope[];
    readonly hasMoreEvents: boolean;
  } {
    if (afterSeq >= latestSeq) {
      return { events: [], hasMoreEvents: false };
    }
    const firstRecent = this.recentEvents[0];
    const lastRecent = this.recentEvents[this.recentEvents.length - 1];
    if (
      firstRecent !== undefined &&
      lastRecent !== undefined &&
      lastRecent.seq === latestSeq &&
      afterSeq + 1 >= firstRecent.seq
    ) {
      const filtered = this.recentEvents.filter((e) => e.seq > afterSeq);
      return {
        events: filtered.slice(0, limit),
        hasMoreEvents: filtered.length > limit,
      };
    }

    const rows = this.ctx.storage.sql
      .exec<{ envelope_json: string }>(
        "SELECT envelope_json FROM events WHERE seq > ? ORDER BY seq ASC LIMIT ?",
        afterSeq,
        limit + 1,
      )
      .toArray();
    const hasMoreEvents = rows.length > limit;
    const sliceRows = hasMoreEvents ? rows.slice(0, limit) : rows;
    const events: GameEventEnvelope[] = [];
    for (const row of sliceRows) {
      const parsed = parseGameEventEnvelope(
        parseJsonUnknown(row.envelope_json),
      );
      if (parsed === null) {
        throw new Error("Corrupted event envelope in DO SQLite");
      }
      events.push(parsed);
    }
    if (!hasMoreEvents && afterSeq === 0 && events.length > 0) {
      this.recentEvents = events.slice(-RECENT_EVENTS_MAX);
    }
    return { events, hasMoreEvents };
  }

  private loadEventBySeq(seq: number): GameEventEnvelope | null {
    const cached = this.recentEvents.find((e) => e.seq === seq);
    if (cached !== undefined) {
      return cached;
    }
    const rows = this.ctx.storage.sql
      .exec<{ envelope_json: string }>(
        "SELECT envelope_json FROM events WHERE seq = ? LIMIT 1",
        seq,
      )
      .toArray();
    const row = rows[0];
    if (row === undefined) {
      return null;
    }
    const parsed = parseGameEventEnvelope(parseJsonUnknown(row.envelope_json));
    if (parsed === null) {
      throw new Error("Corrupted event envelope in DO SQLite");
    }
    return parsed;
  }

  private loadProcessedAction(actionKey: string): ProcessedActionRecord | null {
    const rows = this.ctx.storage.sql
      .exec<{ fingerprint: string; emitted_events_json: string }>(
        "SELECT fingerprint, emitted_events_json FROM processed_actions WHERE action_key = ? LIMIT 1",
        actionKey,
      )
      .toArray();
    return parseProcessedActionRow(rows[0]);
  }

  private persistTransition(
    nextState: VillageState,
    emittedEvents: readonly GameEventEnvelope[],
    epilogueDurationMs: number,
    nowMs: number,
    options?: {
      readonly actionKey?: string | null | undefined;
      readonly actionRecord?: ProcessedActionRecord | undefined;
      readonly scheduleOps?: (() => void) | undefined;
    },
  ): VillageState {
    const leanState: VillageState = {
      ...nextState,
      events: [],
      processedActions: {},
    };
    const snapshotJson = JSON.stringify(leanState);
    try {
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
        if (
          options?.actionKey !== undefined &&
          options.actionKey !== null &&
          options.actionRecord !== undefined
        ) {
          this.ctx.storage.sql.exec(
            `INSERT OR REPLACE INTO processed_actions (action_key, fingerprint, emitted_events_json)
             VALUES (?, ?, ?)`,
            options.actionKey,
            options.actionRecord.fingerprint,
            JSON.stringify(options.actionRecord.emittedEvents),
          );
        }
        if (options?.scheduleOps !== undefined) {
          options.scheduleOps();
        }
      });
    } catch (error) {
      this.invalidateCaches();
      throw error;
    }

    this.cachedVillage = {
      state: leanState,
      epilogueDurationMs,
    };
    this.appendRecentEvents(emittedEvents);
    return leanState;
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

  private async getPlayerAvatarsCached(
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
      nowMs - this.avatarCache.fetchedAtMs < AVATAR_CACHE_TTL_MS
    ) {
      return this.avatarCache.avatars;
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
      this.avatarCache = {
        key: cacheKey,
        avatars,
        fetchedAtMs: nowMs,
      };
      return avatars;
    } catch {
      return {};
    }
  }

  private async getPersonaNamesCached(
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
      nowMs - this.personaNameCache.fetchedAtMs < AVATAR_CACHE_TTL_MS
    ) {
      return this.personaNameCache.names;
    }

    try {
      const placeholders = personaIds.map(() => "?").join(", ");
      const res = await this.env.DB.prepare(
        `SELECT id, name FROM personas WHERE id IN (${placeholders})`,
      )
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
        names,
        fetchedAtMs: nowMs,
      };
      return names;
    } catch {
      return {};
    }
  }

  private async broadcastEvents(
    emittedEvents: readonly GameEventEnvelope[],
    nextState: VillageState,
    options?: { readonly playersChanged?: boolean | undefined },
  ): Promise<void> {
    if (emittedEvents.length === 0) {
      return;
    }
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) {
      return;
    }

    const parsedSockets = sockets.map((ws) => ({
      ws,
      attachment: parseWsAttachment(ws.deserializeAttachment()),
    }));
    const hasUiSocket = parsedSockets.some(
      (entry) => entry.attachment.mode === "ui",
    );
    const userAvatars = hasUiSocket
      ? await this.getPlayerAvatarsCached(nextState, options?.playersChanged)
      : undefined;

    const latestSeq = nextState.nextSeq - 1;
    const projectionCache = new Map<
      string,
      {
        readonly visible: ReturnType<typeof projectEventsForViewer>;
        readonly trustedSystemState: ReturnType<typeof projectStateForViewer>;
      }
    >();

    for (const { ws, attachment } of parsedSockets) {
      const viewerKey =
        attachment.viewer.kind === "user"
          ? `user:${attachment.viewer.userId}`
          : "unauthenticated";
      let projected = projectionCache.get(viewerKey);
      if (projected === undefined) {
        projected = {
          visible: projectEventsForViewer(
            emittedEvents,
            attachment.viewer,
            nextState,
          ),
          trustedSystemState: projectStateForViewer(
            nextState,
            attachment.viewer,
          ),
        };
        projectionCache.set(viewerKey, projected);
      }
      if (projected.visible.length === 0) {
        continue;
      }
      try {
        ws.send(
          JSON.stringify({
            type: "events",
            events: projected.visible,
            latestSeq,
            ...(attachment.mode === "ui" && userAvatars !== undefined
              ? { userAvatars }
              : {}),
            trustedSystemState: projected.trustedSystemState,
          }),
        );
      } catch {}
    }
  }

  private async syncVillagePlayersBestEffort(
    state: VillageState,
  ): Promise<void> {
    try {
      const statements: D1PreparedStatement[] = [
        this.env.DB.prepare(
          "DELETE FROM village_players WHERE village_id = ?",
        ).bind(state.villageId),
        ...state.players.map((player) =>
          this.env.DB.prepare(
            "INSERT INTO village_players (village_id, player_id, user_id, display_name, persona_id, participant_kind) VALUES (?, ?, ?, ?, ?, ?)",
          ).bind(
            state.villageId,
            player.playerId,
            player.userId,
            player.displayName,
            player.personaId ?? null,
            player.participantKind,
          ),
        ),
      ];
      await this.env.DB.batch(statements);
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
    const loaded = this.loadVillageMeta();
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
      archivedState = this.persistTransition(
        closeResult.state,
        closeResult.emittedEvents,
        loaded.epilogueDurationMs,
        nowMs,
        {
          scheduleOps: () => {
            this.ctx.storage.sql.exec(
              "UPDATE scheduled_tasks SET status = 'cancelled' WHERE status = 'pending'",
            );
          },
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
      archivedState = this.persistTransition(
        abandonResult.state,
        abandonResult.emittedEvents,
        loaded.epilogueDurationMs,
        nowMs,
        {
          scheduleOps: () => {
            this.ctx.storage.sql.exec(
              "UPDATE scheduled_tasks SET status = 'cancelled' WHERE status = 'pending'",
            );
          },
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

    const allEvents = this.loadAllEventsFromSql();
    const fullArchivedState: VillageState = {
      ...archivedState,
      events: allEvents,
    };

    const finalStatus: "archived" | "abandoned" =
      fullArchivedState.status === "archived" ? "archived" : "abandoned";
    const r2Prefix = `archives/${fullArchivedState.villageId}`;
    const archivedAt = new Date(nowMs).toISOString();
    const jsonl =
      allEvents.map((e) => JSON.stringify(e)).join("\n") +
      (allEvents.length > 0 ? "\n" : "");
    const summary = this.buildArchiveSummary(fullArchivedState, archivedAt);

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
        fullArchivedState.players.length,
        r2Prefix,
        archivedAt,
        fullArchivedState.villageId,
      )
      .run();

    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(
          JSON.stringify({
            type: "archived",
            villageId: fullArchivedState.villageId,
            archivedAt,
          }),
        );
        ws.close(1000, "Village archived");
      } catch {}
    }

    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.invalidateCaches();

    return { ok: true, status: finalStatus, r2Prefix };
  }

  override async alarm(): Promise<void> {
    const nowMs = Date.now();
    const loaded = this.loadVillageMeta();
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
        currentState = this.persistTransition(
          result.state,
          result.emittedEvents,
          epilogueDurationMs,
          nowMs,
          {
            scheduleOps: () => {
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
          },
        );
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
        mode: current.mode,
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

    if (this.loadVillageMeta() !== null) {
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

    const persistedState = this.persistTransition(
      result.state,
      result.emittedEvents,
      parsed.epilogueDurationMs,
      nowMs,
    );
    await this.syncVillagePlayersBestEffort(persistedState);

    const creatorViewer: Viewer = {
      kind: "user",
      userId: parsed.input.creatorUserId,
    };
    const maxPlayers = Object.values(
      persistedState.config.roleComposition,
    ).reduce((sum, count) => sum + count, 0);

    return jsonResponse(
      {
        villageId: persistedState.villageId,
        status: persistedState.status,
        playerCount: persistedState.players.length,
        maxPlayers,
        seq: persistedState.nextSeq - 1,
        trustedSystemState: projectStateForViewer(
          persistedState,
          creatorViewer,
        ),
        events: projectEventsForViewer(
          result.emittedEvents,
          creatorViewer,
          persistedState,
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

    const loaded = this.loadVillageMeta();
    if (loaded === null) {
      return errorResponse({
        code: "NOT_FOUND",
        message: "Village not found",
        retryable: false,
      });
    }

    const actionKey = getActionCacheKey(command);
    const cachedAction =
      actionKey !== null ? this.loadProcessedAction(actionKey) : null;
    const stateForApply: VillageState =
      actionKey !== null && cachedAction !== null
        ? {
            ...loaded.state,
            processedActions: { [actionKey]: cachedAction },
          }
        : loaded.state;

    const replyTargetEnvelope =
      command.kind === "post_speech" && command.replyToSeq !== undefined
        ? this.loadEventBySeq(command.replyToSeq)
        : undefined;

    const nowMs = Date.now();
    const result = applyCommand(
      stateForApply,
      command,
      nowMs,
      replyTargetEnvelope !== undefined ? { replyTargetEnvelope } : undefined,
    );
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

    const actionRecord =
      actionKey !== null ? result.state.processedActions[actionKey] : undefined;

    const persistedState = this.persistTransition(
      finalState,
      allEmitted,
      loaded.epilogueDurationMs,
      nowMs,
      {
        actionKey,
        actionRecord,
        scheduleOps: () => {
          this.scheduleTasksForTransition(
            loaded.state.status,
            finalState,
            allEmitted,
            loaded.epilogueDurationMs,
            nowMs,
          );
        },
      },
    );

    const playersChanged =
      command.kind === "join_village" || command.kind === "leave_village";
    await this.syncNextAlarm();
    if (playersChanged) {
      await this.syncVillagePlayersBestEffort(persistedState);
    }
    await this.broadcastEvents(allEmitted, persistedState, { playersChanged });

    return jsonResponse({
      deduplicated: false,
      status: persistedState.status,
      phase: persistedState.phase,
      dayNumber: persistedState.dayNumber,
      phaseEndsAt:
        persistedState.phaseEndsAtMs !== null
          ? new Date(persistedState.phaseEndsAtMs).toISOString()
          : null,
      playerCount: persistedState.players.length,
      emittedEvents: projectEventsForViewer(allEmitted, viewer, persistedState),
      trustedSystemState: projectStateForViewer(persistedState, viewer),
    });
  }

  private async serveEventsPage(request: Request, url: URL): Promise<Response> {
    const loaded = this.loadVillageMeta();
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
    const includeAvatars = url.searchParams.get("includeAvatars") !== "0";
    const afterSeq =
      afterSeqParam !== null && /^\d+$/.test(afterSeqParam)
        ? Number(afterSeqParam)
        : 0;
    const limit =
      limitParam !== null && /^\d+$/.test(limitParam)
        ? Math.min(Math.max(Number(limitParam), 1), MAX_EVENTS_LIMIT)
        : 50;

    const latestSeq = loaded.state.nextSeq - 1;
    const { events: sliced, hasMoreEvents } = this.loadEventsAfter(
      afterSeq,
      limit,
      latestSeq,
    );
    const lastSliced = sliced[sliced.length - 1];
    const trustedSystemState = projectStateForViewer(loaded.state, viewer);
    const visibleEvents = projectEventsForViewer(sliced, viewer, loaded.state);
    const shouldLoadPersonaNames =
      includeAvatars &&
      (loaded.state.status === "epilogue" ||
        loaded.state.status === "archived");
    const [userAvatars, personaNames] = includeAvatars
      ? await Promise.all([
          this.getPlayerAvatarsCached(loaded.state),
          shouldLoadPersonaNames
            ? this.getPersonaNamesCached(loaded.state)
            : Promise.resolve<Record<string, string>>({}),
        ])
      : [undefined, undefined];

    return jsonResponse(
      {
        latestSeq,
        hasMoreEvents,
        nextAfterSeq: lastSliced !== undefined ? lastSliced.seq : afterSeq,
        trustedSystemState,
        events: visibleEvents,
        ...(userAvatars !== undefined ? { userAvatars } : {}),
        ...(personaNames !== undefined ? { personaNames } : {}),
      },
      200,
      includeAvatars ? { "X-Molf-Enriched": "1" } : undefined,
    );
  }

  private async handleInternalSnapshot(
    request: Request,
    url: URL,
  ): Promise<Response> {
    return this.serveEventsPage(request, url);
  }

  private async handleInternalEvents(
    request: Request,
    url: URL,
  ): Promise<Response> {
    return this.serveEventsPage(request, url);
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
    const mode: WsConnectionMode =
      url.searchParams.get("mode") === "wait" ? "wait" : "ui";

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      viewer,
      lastAckSeq: afterSeq,
      mode,
    });

    const loaded = this.loadVillageMeta();
    if (loaded !== null) {
      const latestSeq = loaded.state.nextSeq - 1;
      const { events: delta } = this.loadEventsAfter(
        afterSeq,
        MAX_EVENTS_LIMIT,
        latestSeq,
      );
      const visibleEvents = projectEventsForViewer(delta, viewer, loaded.state);
      const trustedSystemState = projectStateForViewer(loaded.state, viewer);
      const userAvatars =
        mode === "ui"
          ? await this.getPlayerAvatarsCached(loaded.state)
          : undefined;
      server.send(
        JSON.stringify({
          type: "events",
          events: visibleEvents,
          latestSeq,
          ...(userAvatars !== undefined ? { userAvatars } : {}),
          trustedSystemState,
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

    const loaded = this.loadVillageMeta();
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
      events: [],
    };
    const persistedState = this.persistTransition(
      nextState,
      [envelope],
      loaded.epilogueDurationMs,
      nowMs,
    );
    await this.broadcastEvents([envelope], persistedState);
    return jsonResponse({
      ok: true,
      seq: envelope.seq,
      villageId: persistedState.villageId,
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
