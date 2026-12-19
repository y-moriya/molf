import { DurableObject } from "cloudflare:workers";
import {
  type ApiError,
  applyCommand,
  areAllAlivePlayersVoted,
  createVillage,
  type EventPhase,
  type GameEventEnvelope,
  type GamePhase,
  getActionCacheKey,
  getTotalSeats,
  isPlainObject,
  isTerminalVillageStatus,
  type ProcessedActionRecord,
  parseEventSeq,
  projectEventsForViewer,
  projectStateForViewer,
  type Viewer,
  type VillageState,
} from "@molf/engine";
import {
  buildArchiveSummaryFromMeta,
  extractArchiveFromRawEvents,
  writeArchiveObjectsToR2,
} from "./do/archive";
import {
  syncD1VillageIndexBestEffort,
  syncVillagePlayersDelta,
  VillageMetadataD1Cache,
} from "./do/d1-sync";
import {
  errorResponse,
  jsonResponse,
  type LoadedVillage,
  parseCreateInput,
  parseProcessedActionRow,
  parseVillageCommand,
  parseWsAttachment,
  reconstructLegacyAggregates,
  type ScheduledTaskRow,
  validationErrorResponse,
  type WsConnectionMode,
} from "./do/protocol";
import type { Env } from "./env";
import {
  MAX_EVENTS_LIMIT,
  parseGameEventEnvelope,
  parseJsonUnknown,
  parseViewer,
  parseVillageStateSnapshot,
} from "./validation";

const RECENT_EVENTS_MAX = 128;

function findEventIndexBySeq(
  events: readonly GameEventEnvelope[],
  seq: number,
): number {
  const len = events.length;
  if (len === 0) {
    return -1;
  }
  const first = events[0];
  const last = events[len - 1];
  if (first === undefined || last === undefined) {
    return -1;
  }
  if (seq < first.seq || seq > last.seq) {
    return -1;
  }
  const guessedIdx = seq - first.seq;
  if (guessedIdx >= 0 && guessedIdx < len && events[guessedIdx]?.seq === seq) {
    return guessedIdx;
  }
  let lo = 0;
  let hi = len - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const midSeq = events[mid]?.seq;
    if (midSeq === undefined) {
      return -1;
    }
    if (midSeq === seq) {
      return mid;
    }
    if (midSeq < seq) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return -1;
}

function findFirstEventIndexAfter(
  events: readonly GameEventEnvelope[],
  afterSeq: number,
): number {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const midSeq = events[mid]?.seq ?? 0;
    if (midSeq <= afterSeq) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export class VillageDO extends DurableObject<Env> {
  private tablesEnsured = false;
  private cachedVillage: LoadedVillage | null = null;
  private recentEvents: GameEventEnvelope[] = [];
  private readonly metadataCache = new VillageMetadataD1Cache();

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
    this.metadataCache.invalidate();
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
      CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_status_fire
        ON scheduled_tasks(status, fire_at);
      CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_type_status
        ON scheduled_tasks(task_type, status);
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
      for (const event of emittedEvents) {
        this.recentEvents.push(event);
      }
      if (this.recentEvents.length > RECENT_EVENTS_MAX) {
        this.recentEvents = this.recentEvents.slice(-RECENT_EVENTS_MAX);
      }
      return;
    }
    this.recentEvents = [];
  }

  private seedRecentEvents(
    events: readonly GameEventEnvelope[],
    latestSeq: number,
  ): void {
    const firstLoaded = events[0];
    const lastLoaded = events[events.length - 1];
    if (
      firstLoaded === undefined ||
      lastLoaded === undefined ||
      lastLoaded.seq !== latestSeq
    ) {
      return;
    }
    const firstRecent = this.recentEvents[0];
    const lastRecent = this.recentEvents[this.recentEvents.length - 1];
    if (
      firstRecent !== undefined &&
      lastRecent !== undefined &&
      firstLoaded.seq <= lastRecent.seq + 1 &&
      firstRecent.seq < firstLoaded.seq
    ) {
      const cutIdx = findFirstEventIndexAfter(
        this.recentEvents,
        firstLoaded.seq - 1,
      );
      const merged = this.recentEvents.slice(0, cutIdx);
      for (const event of events) {
        merged.push(event);
      }
      this.recentEvents =
        merged.length > RECENT_EVENTS_MAX
          ? merged.slice(-RECENT_EVENTS_MAX)
          : merged;
      return;
    }
    this.recentEvents = events.slice(-RECENT_EVENTS_MAX);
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
      const startIdx = findFirstEventIndexAfter(this.recentEvents, afterSeq);
      const available = this.recentEvents.length - startIdx;
      return {
        events: this.recentEvents.slice(startIdx, startIdx + limit),
        hasMoreEvents: available > limit,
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
    if (!hasMoreEvents && events.length > 0) {
      this.seedRecentEvents(events, latestSeq);
    }
    return { events, hasMoreEvents };
  }

  private loadEventBySeq(seq: number): GameEventEnvelope | null {
    const cachedIdx = findEventIndexBySeq(this.recentEvents, seq);
    if (cachedIdx >= 0) {
      return this.recentEvents[cachedIdx] ?? null;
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

  private loadProcessedAction(actionKey: string) {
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
        "DELETE FROM scheduled_tasks WHERE task_type = 'phase_deadline' AND status = 'pending'",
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
        "DELETE FROM scheduled_tasks WHERE task_type = 'phase_deadline' AND status = 'pending'",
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
      ? await this.metadataCache.getPlayerAvatars(
          this.env.DB,
          nextState,
          options?.playersChanged,
        )
      : undefined;

    const latestSeq = nextState.nextSeq - 1;
    const projectionCache = new Map<
      string,
      {
        readonly visible: ReturnType<typeof projectEventsForViewer>;
        readonly trustedSystemState: ReturnType<typeof projectStateForViewer>;
      }
    >();
    const payloadCache = new Map<string, string>();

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
      const payloadKey = `${viewerKey}:${attachment.mode}`;
      let serialized = payloadCache.get(payloadKey);
      if (serialized === undefined) {
        serialized = JSON.stringify({
          type: "events",
          events: projected.visible,
          latestSeq,
          ...(attachment.mode === "ui" && userAvatars !== undefined
            ? { userAvatars }
            : {}),
          trustedSystemState: projected.trustedSystemState,
        });
        payloadCache.set(payloadKey, serialized);
      }
      try {
        ws.send(serialized);
      } catch {}
    }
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
              "DELETE FROM scheduled_tasks WHERE status = 'pending'",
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
              "DELETE FROM scheduled_tasks WHERE status = 'pending'",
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

    const finalStatus: "archived" | "abandoned" =
      archivedState.status === "archived" ? "archived" : "abandoned";
    const r2Prefix = `archives/${archivedState.villageId}`;
    const archivedAt = new Date(nowMs).toISOString();
    const { jsonl, meta } = extractArchiveFromRawEvents(
      this.ctx.storage.sql,
      archivedAt,
    );
    const summary = buildArchiveSummaryFromMeta(
      archivedState,
      meta,
      archivedAt,
    );

    await writeArchiveObjectsToR2(this.env.ARCHIVES, r2Prefix, jsonl, summary);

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
            "DELETE FROM scheduled_tasks WHERE task_id = ?",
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
            "DELETE FROM scheduled_tasks WHERE task_id = ?",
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
                "DELETE FROM scheduled_tasks WHERE task_id = ?",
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
            "DELETE FROM scheduled_tasks WHERE task_id = ?",
            task.task_id,
          );
          continue;
        }
        shouldArchive = true;
        continue;
      }

      this.ctx.storage.sql.exec(
        "DELETE FROM scheduled_tasks WHERE task_id = ?",
        task.task_id,
      );
    }

    if (stateChanged) {
      await syncD1VillageIndexBestEffort(this.env.DB, currentState);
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
    await syncVillagePlayersDelta(this.env.DB, persistedState.villageId, {
      kind: "replace_all",
      players: persistedState.players,
    });

    const creatorViewer: Viewer = {
      kind: "user",
      userId: parsed.input.creatorUserId,
    };
    const maxPlayers = getTotalSeats(persistedState.config.roleComposition);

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
    if (command.kind === "join_village") {
      const joinedEvent = allEmitted.find(
        (e) => e.payload.kind === "player_joined",
      );
      const joinedPayload =
        joinedEvent?.payload.kind === "player_joined"
          ? joinedEvent.payload
          : null;
      const joinedPlayer =
        joinedPayload !== null
          ? persistedState.players.find(
              (p) => p.playerId === joinedPayload.playerId,
            )
          : undefined;
      if (joinedPlayer !== undefined) {
        await syncVillagePlayersDelta(this.env.DB, persistedState.villageId, {
          kind: "upsert",
          player: joinedPlayer,
        });
      } else {
        await syncVillagePlayersDelta(this.env.DB, persistedState.villageId, {
          kind: "replace_all",
          players: persistedState.players,
        });
      }
    } else if (command.kind === "leave_village") {
      const leftEvent = allEmitted.find(
        (e) => e.payload.kind === "player_left",
      );
      if (leftEvent?.payload.kind === "player_left") {
        await syncVillagePlayersDelta(this.env.DB, persistedState.villageId, {
          kind: "delete",
          playerId: leftEvent.payload.playerId,
        });
      } else {
        await syncVillagePlayersDelta(this.env.DB, persistedState.villageId, {
          kind: "replace_all",
          players: persistedState.players,
        });
      }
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
      includeAvatars && isTerminalVillageStatus(loaded.state.status);
    const [userAvatars, personaNames] = includeAvatars
      ? await Promise.all([
          this.metadataCache.getPlayerAvatars(this.env.DB, loaded.state),
          shouldLoadPersonaNames
            ? this.metadataCache.getPersonaNames(this.env.DB, loaded.state)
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
          ? await this.metadataCache.getPlayerAvatars(this.env.DB, loaded.state)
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
        : isTerminalVillageStatus(state.status)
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
    if (
      request.method === "GET" &&
      (url.pathname === "/internal/snapshot" ||
        url.pathname === "/internal/events")
    ) {
      return this.serveEventsPage(request, url);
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
