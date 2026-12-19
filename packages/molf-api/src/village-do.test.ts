import {
  createVillage,
  type GameEventEnvelope,
  type PlayerId,
  parseClientActionId,
  parseUserId,
  parseVillageId,
  type UserId,
  type VillageId,
} from "@molf/engine";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "./env";

vi.mock("cloudflare:workers", () => {
  return {
    DurableObject: class {
      protected readonly ctx: DurableObjectState;
      protected readonly env: Env;
      constructor(ctx: DurableObjectState, env: Env) {
        this.ctx = ctx;
        this.env = env;
      }
    },
  };
});

interface SqliteStatement {
  all(...params: unknown[]): Record<string, unknown>[];
  run(...params: unknown[]): { changes: number };
}

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

let DatabaseSyncCtor: new (location: string) => SqliteDatabase;

beforeAll(async () => {
  const mod = (await import("node:sqlite" as string)) as {
    DatabaseSync: new (location: string) => SqliteDatabase;
  };
  DatabaseSyncCtor = mod.DatabaseSync;
});

interface Metrics {
  sqlExecCalls: number;
  rowsRead: number;
  rowsWritten: number;
  d1PrepareCalls: number;
  d1BatchCalls: number;
}

function createSqliteStorageMock(): {
  storage: DurableObjectStorage;
  db: SqliteDatabase;
  metrics: Metrics;
  getAlarmAt: () => number | null;
  getAcceptedWebSockets: () => WebSocket[];
} {
  let sqlite = new DatabaseSyncCtor(":memory:");
  let alarmAt: number | null = null;
  const acceptedSockets: WebSocket[] = [];
  const metrics: Metrics = {
    sqlExecCalls: 0,
    rowsRead: 0,
    rowsWritten: 0,
    d1PrepareCalls: 0,
    d1BatchCalls: 0,
  };

  const makeCursor = <T extends Record<string, SqlStorageValue>>(rows: T[]) => {
    let index = 0;
    return {
      columnNames: rows[0] ? Object.keys(rows[0]) : [],
      rowsRead: rows.length,
      rowsWritten: 0,
      toArray: () => rows,
      one: () => {
        const first = rows[0];
        if (rows.length !== 1 || first === undefined) {
          throw new Error(`Expected 1 row, got ${rows.length}`);
        }
        return first;
      },
      raw: () => rows.map((r) => Object.values(r)),
      next: () => {
        const value = rows[index];
        if (index < rows.length && value !== undefined) {
          index += 1;
          return { done: false as const, value };
        }
        return { done: true as const, value: undefined };
      },
      [Symbol.iterator]() {
        return rows.values();
      },
    } as unknown as SqlStorageCursor<T>;
  };

  const sql = {
    exec<T extends Record<string, SqlStorageValue>>(
      query: string,
      ...bindings: unknown[]
    ): SqlStorageCursor<T> {
      metrics.sqlExecCalls += 1;
      const trimmed = query.trim();
      if (bindings.length === 0 && trimmed.includes(";")) {
        sqlite.exec(trimmed);
        return makeCursor([] as T[]);
      }
      const isSelect = /^\s*SELECT\b/i.test(trimmed);
      const stmt = sqlite.prepare(trimmed);
      if (isSelect) {
        const rows = stmt.all(...bindings) as T[];
        metrics.rowsRead += rows.length;
        return makeCursor(rows);
      }
      const res = stmt.run(...bindings);
      metrics.rowsWritten += res.changes;
      return makeCursor([] as T[]);
    },
    get databaseSize(): number {
      return 0;
    },
    Cursor: Object as unknown,
    Statement: Object as unknown,
  } as unknown as SqlStorage;

  const storage = {
    sql,
    transactionSync<T>(closure: () => T): T {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const result = closure();
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    async setAlarm(scheduledTime: number | Date): Promise<void> {
      alarmAt =
        typeof scheduledTime === "number"
          ? scheduledTime
          : scheduledTime.getTime();
    },
    async getAlarm(): Promise<number | null> {
      return alarmAt;
    },
    async deleteAlarm(): Promise<void> {
      alarmAt = null;
    },
    async deleteAll(): Promise<void> {
      sqlite.close();
      sqlite = new DatabaseSyncCtor(":memory:");
      alarmAt = null;
      acceptedSockets.length = 0;
    },
  } as unknown as DurableObjectStorage;

  return {
    storage,
    get db() {
      return sqlite;
    },
    metrics,
    getAlarmAt: () => alarmAt,
    getAcceptedWebSockets: () => acceptedSockets,
  };
}

function createMockEnv(metrics: Metrics): {
  env: Env;
  r2Objects: Map<string, string>;
  d1Users: Map<string, string>;
  d1Personas: Map<string, string>;
  d1Queries: string[];
} {
  const r2Objects = new Map<string, string>();
  const d1Users = new Map<string, string>();
  const d1Personas = new Map<string, string>();
  const d1Queries: string[] = [];

  const makeStmt = (query: string, bindings: unknown[] = []) => {
    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        return makeStmt(query, values);
      },
      async first() {
        return null;
      },
      async run() {
        return {
          results: [],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: 1,
            last_row_id: 0,
            changed_db: true,
            changes: 1,
          },
        };
      },
      all: (async <T = Record<string, unknown>>() => {
        if (query.includes("SELECT id, avatar_url FROM users")) {
          const rows = bindings
            .filter((id): id is string => typeof id === "string")
            .map((id) => ({ id, avatar_url: d1Users.get(id) ?? null }));
          return {
            results: rows as unknown as T[],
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
        if (query.includes("SELECT id, name FROM personas")) {
          const rows = bindings
            .filter((id): id is string => typeof id === "string")
            .flatMap((id) => {
              const name = d1Personas.get(id);
              return name !== undefined ? [{ id, name }] : [];
            });
          return {
            results: rows as unknown as T[],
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
        return {
          results: [] as T[],
          success: true,
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        };
      }) as D1PreparedStatement["all"],
      raw: (async () => []) as unknown as D1PreparedStatement["raw"],
    };
    return stmt;
  };

  const DB = {
    prepare(query: string) {
      metrics.d1PrepareCalls += 1;
      d1Queries.push(query);
      return makeStmt(query);
    },
    async batch(statements: D1PreparedStatement[]) {
      metrics.d1BatchCalls += 1;
      const results = [];
      for (const s of statements) {
        results.push(await s.run());
      }
      return results;
    },
    async exec() {
      return { count: 0, duration: 0 };
    },
    withSession() {
      throw new Error("not implemented");
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;

  const ARCHIVES = {
    async put(key: string, value: string) {
      r2Objects.set(key, value);
      return null;
    },
    async get(key: string) {
      const val = r2Objects.get(key);
      if (val === undefined) return null;
      return { text: async () => val };
    },
  } as unknown as R2Bucket;

  const env: Env = {
    VILLAGE_DO: {} as DurableObjectNamespace,
    DB,
    ARCHIVES,
  };
  return { env, r2Objects, d1Users, d1Personas, d1Queries };
}

function mustUserId(raw: string): UserId {
  const id = parseUserId(raw);
  if (id === null) throw new Error(`bad userId: ${raw}`);
  return id;
}

function mustVillageId(raw: string): VillageId {
  const id = parseVillageId(raw);
  if (id === null) throw new Error(`bad villageId: ${raw}`);
  return id;
}

function mustActionId(raw: string) {
  const id = parseClientActionId(raw);
  if (id === null) throw new Error(`bad actionId: ${raw}`);
  return id;
}

async function doJson(
  doInst: { fetch(req: Request): Promise<Response> },
  path: string,
  options: { method?: string; body?: unknown; viewer?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.viewer !== undefined) {
    headers["X-Molf-Viewer"] = JSON.stringify(options.viewer);
  }
  const res = await doInst.fetch(
    new Request(`https://village-do${path}`, {
      method: options.method ?? "GET",
      headers,
      ...(options.body !== undefined
        ? { body: JSON.stringify(options.body) }
        : {}),
    }),
  );
  const text = await res.text();
  return {
    status: res.status,
    json: JSON.parse(text) as Record<string, unknown>,
  };
}

describe("VillageDO optimized storage, caching, and D1 usage", () => {
  it("keeps snapshot_json bounded, skips D1 on non-player commands, and uses O(1) SQLite reads on cache hit & miss", async () => {
    const { VillageDO } = await import("./village-do");
    const mockStorage = createSqliteStorageMock();
    const { env, r2Objects, d1Users } = createMockEnv(mockStorage.metrics);
    const sockets: {
      attachment: unknown;
      sent: string[];
      closed: boolean;
    }[] = [];

    const ctx = {
      storage: mockStorage.storage,
      acceptWebSocket() {},
      getWebSockets() {
        return sockets.map(
          (s) =>
            ({
              deserializeAttachment: () => s.attachment,
              serializeAttachment: (v: unknown) => {
                s.attachment = v;
              },
              send: (msg: string) => {
                s.sent.push(msg);
              },
              close: () => {
                s.closed = true;
              },
            }) as unknown as WebSocket,
        );
      },
      setWebSocketAutoResponse() {},
    } as unknown as DurableObjectState;

    const doInstance = new VillageDO(ctx, env);
    const villageId = mustVillageId("v_do_opt_01");
    const creator = mustUserId("u_1");
    for (let i = 1; i <= 7; i += 1) {
      d1Users.set(`u_${i}`, `https://example.com/avatar_${i}.png`);
    }

    const createRes = await doJson(doInstance, "/internal/create", {
      method: "POST",
      body: {
        villageId,
        creatorUserId: creator,
        name: "DO Perf Village",
        rngSeed: 42,
        epilogueDurationMs: 1000,
        speechCooldownMs: 0,
        maxDailySpeeches: 500,
        roleComposition: {
          villager: 4,
          werewolf: 1,
          madman: 0,
          seer: 1,
          medium: 1,
          bodyguard: 1,
        },
      },
    });
    expect(createRes.status).toBe(201);

    for (let i = 1; i <= 7; i += 1) {
      const joinRes = await doJson(doInstance, "/internal/command", {
        method: "POST",
        body: {
          viewer: { kind: "user", userId: `u_${i}` },
          command: {
            kind: "join_village",
            clientActionId: `join_${i}`,
            actor: { userId: `u_${i}`, authMethod: "api_token" },
            displayName: `Player${i}`,
            participantKind: "ai_agent",
          },
        },
      });
      expect(joinRes.status).toBe(200);
    }

    const startRes = await doJson(doInstance, "/internal/command", {
      method: "POST",
      body: {
        viewer: { kind: "user", userId: creator },
        command: {
          kind: "start_game",
          clientActionId: "start_1",
          actor: { userId: creator, authMethod: "api_token" },
        },
      },
    });
    expect(startRes.status).toBe(200);

    // Advance Night 1 -> Day 2
    const stateAfterStart = startRes.json.trustedSystemState as {
      phaseEndsAt: string;
    };
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.parse(stateAfterStart.phaseEndsAt) + 100);
      await doInstance.alarm();

      // Attach a "wait"-mode WebSocket (should not trigger D1 avatar lookup!)
      sockets.push({
        attachment: {
          viewer: { kind: "user", userId: creator },
          lastAckSeq: 0,
          mode: "wait",
        },
        sent: [],
        closed: false,
      });

      // Reset counters before posting 200 speeches
      mockStorage.metrics.d1PrepareCalls = 0;
      mockStorage.metrics.d1BatchCalls = 0;
      mockStorage.metrics.rowsRead = 0;

      for (let i = 0; i < 200; i += 1) {
        const speakerUser = `u_${(i % 7) + 1}`;
        const speechRes = await doJson(doInstance, "/internal/command", {
          method: "POST",
          body: {
            viewer: { kind: "user", userId: speakerUser },
            command: {
              kind: "post_speech",
              clientActionId: `sp_${i}`,
              actor: { userId: speakerUser, authMethod: "api_token" },
              channel: "public",
              content: `発言番号 ${i}`,
              ...(i === 1 ? { replyToSeq: 1 } : {}),
            },
          },
        });
        expect(speechRes.status).toBe(200);
      }

      // Zero D1 queries during 200 speeches (no players changed, no UI sockets)
      expect(mockStorage.metrics.d1PrepareCalls).toBe(0);
      expect(mockStorage.metrics.d1BatchCalls).toBe(0);
      // Wait-mode socket received pushes without userAvatars
      const firstSocket = sockets[0];
      expect(firstSocket?.sent.length).toBe(200);
      const samplePush = JSON.parse(firstSocket?.sent[0] ?? "{}") as Record<
        string,
        unknown
      >;
      expect(samplePush.userAvatars).toBeUndefined();

      // Deduplication via processed_actions (1-row lookup, 0 writes)
      const dedupRowsBefore = mockStorage.metrics.rowsRead;
      const dedupWritesBefore = mockStorage.metrics.rowsWritten;
      const dedupRes = await doJson(doInstance, "/internal/command", {
        method: "POST",
        body: {
          viewer: { kind: "user", userId: "u_1" },
          command: {
            kind: "post_speech",
            clientActionId: "sp_0",
            actor: { userId: "u_1", authMethod: "api_token" },
            channel: "public",
            content: "発言番号 0",
          },
        },
      });
      expect(dedupRes.status).toBe(200);
      expect(dedupRes.json.deduplicated).toBe(true);
      expect(mockStorage.metrics.rowsRead - dedupRowsBefore).toBe(1);
      expect(mockStorage.metrics.rowsWritten - dedupWritesBefore).toBe(0);

      // Snapshot size remains bounded (processedActions & events not embedded)
      const snapRows = mockStorage.db
        .prepare("SELECT snapshot_json FROM village_state WHERE id = 1")
        .all() as { snapshot_json: string }[];
      const snapshotJson = snapRows[0]?.snapshot_json ?? "";
      expect(snapshotJson.length).toBeGreaterThan(0);
      expect(snapshotJson.length).toBeLessThan(8_000);
      const parsedSnap = JSON.parse(snapshotJson) as {
        events: unknown[];
        processedActions: Record<string, unknown>;
      };
      expect(parsedSnap.events).toEqual([]);
      expect(parsedSnap.processedActions).toEqual({});

      // Cache hit GET /internal/events with no new events -> 0 SQLite rows read, 0 D1 calls
      const latestSeqRes = await doJson(
        doInstance,
        "/internal/events?afterSeq=0&limit=1&includeAvatars=0",
        { viewer: { kind: "user", userId: creator } },
      );
      const latestSeq = latestSeqRes.json.latestSeq as number;
      expect(latestSeq).toBeGreaterThan(200);

      mockStorage.metrics.rowsRead = 0;
      mockStorage.metrics.d1PrepareCalls = 0;
      const caughtUpRes = await doJson(
        doInstance,
        `/internal/events?afterSeq=${latestSeq}&limit=50&includeAvatars=0`,
        { viewer: { kind: "user", userId: creator } },
      );
      expect(caughtUpRes.status).toBe(200);
      expect(caughtUpRes.json.events).toEqual([]);
      expect(mockStorage.metrics.rowsRead).toBe(0);
      expect(mockStorage.metrics.d1PrepareCalls).toBe(0);

      // Cache hit GET /internal/events for recent 5 events -> 0 SQLite rows read (served from ring buffer)
      mockStorage.metrics.rowsRead = 0;
      const tailRes = await doJson(
        doInstance,
        `/internal/events?afterSeq=${latestSeq - 5}&limit=50&includeAvatars=0`,
        { viewer: { kind: "user", userId: creator } },
      );
      expect(tailRes.status).toBe(200);
      expect((tailRes.json.events as unknown[]).length).toBe(5);
      expect(mockStorage.metrics.rowsRead).toBe(0);

      // Simulate Hibernation wake-up (fresh VillageDO instance, cold in-memory cache)
      const wokenDo = new VillageDO(ctx, env);
      mockStorage.metrics.rowsRead = 0;
      const coldDeltaRes = await doJson(
        wokenDo,
        `/internal/events?afterSeq=${latestSeq - 3}&limit=50&includeAvatars=0`,
        { viewer: { kind: "user", userId: creator } },
      );
      expect(coldDeltaRes.status).toBe(200);
      expect((coldDeltaRes.json.events as unknown[]).length).toBe(3);
      // Only 1 row (village_state) + 3 rows (events range) = 4 rows read (instead of 210+ rows!)
      expect(mockStorage.metrics.rowsRead).toBe(4);

      // Archive to R2 and cleanup
      const archiveRes = await doJson(wokenDo, "/internal/archive", {
        method: "POST",
      });
      expect(archiveRes.status).toBe(200);
      expect(archiveRes.json.status).toBe("abandoned");
      expect(r2Objects.has(`archives/${villageId}/events.jsonl`)).toBe(true);
      expect(r2Objects.has(`archives/${villageId}/summary.json`)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("migrates legacy VillageDO snapshot (missing abilityRecords, embedded processedActions) transparently", async () => {
    const { VillageDO } = await import("./village-do");
    const mockStorage = createSqliteStorageMock();
    const { env } = createMockEnv(mockStorage.metrics);

    const ctx = {
      storage: mockStorage.storage,
      acceptWebSocket() {},
      getWebSockets() {
        return [];
      },
    } as unknown as DurableObjectState;

    // Seed legacy format directly into SQLite before instantiating VillageDO
    const villageId = mustVillageId("v_legacy_01");
    const creator = mustUserId("u_leg_1");
    const init = createVillage(
      {
        villageId,
        creatorUserId: creator,
        name: "Legacy Village",
        rngSeed: 7,
        roleComposition: {
          villager: 3,
          werewolf: 1,
          madman: 0,
          seer: 1,
          medium: 0,
          bodyguard: 0,
        },
      },
      1_700_000_000_000,
    );
    if (!init.ok) throw new Error("init failed");

    const fortuneEvent: GameEventEnvelope = {
      seq: 2 as GameEventEnvelope["seq"],
      villageId,
      occurredAt: "2026-01-01T00:00:01.000Z",
      phase: "night",
      dayNumber: 1,
      visibility: { kind: "player", playerId: "p_01" as PlayerId },
      payload: {
        kind: "fortune_result",
        seerPlayerId: "p_01" as PlayerId,
        targetPlayerId: "p_02" as PlayerId,
        result: "werewolf",
      },
    };

    const firstEmitted = init.emittedEvents[0];
    if (firstEmitted === undefined) throw new Error("missing emitted event");

    const legacySnapshot = {
      ...init.state,
      nextSeq: 3,
      events: [],
      abilityRecords: undefined,
      processedActions: {
        [`${creator}:${mustActionId("legacy_act")}`]: {
          fingerprint: JSON.stringify({
            kind: "post_speech",
            channel: "public",
            content: "hello",
            replyToSeq: null,
          }),
          emittedEvents: [firstEmitted],
        },
      },
    };
    delete (legacySnapshot as { abilityRecords?: unknown }).abilityRecords;

    const doInstance = new VillageDO(ctx, env);
    mockStorage.db
      .prepare(
        "INSERT INTO village_state (id, snapshot_json, epilogue_duration_ms, updated_at) VALUES (1, ?, 1000, 1700000000000)",
      )
      .run(JSON.stringify(legacySnapshot));
    mockStorage.db
      .prepare("INSERT INTO events (seq, envelope_json) VALUES (?, ?)")
      .run(1, JSON.stringify(firstEmitted));
    mockStorage.db
      .prepare("INSERT INTO events (seq, envelope_json) VALUES (?, ?)")
      .run(2, JSON.stringify(fortuneEvent));

    const snapRes = await doJson(doInstance, "/internal/snapshot", {
      viewer: { kind: "user", userId: creator },
    });
    expect(snapRes.status).toBe(200);

    // After first read, processedActions was migrated to processed_actions table & cleared from snapshot_json
    const migratedSnapRow = mockStorage.db
      .prepare("SELECT snapshot_json FROM village_state WHERE id = 1")
      .all() as { snapshot_json: string }[];
    const migratedJson = JSON.parse(
      migratedSnapRow[0]?.snapshot_json ?? "{}",
    ) as {
      processedActions: Record<string, unknown>;
      abilityRecords: unknown[];
    };
    expect(migratedJson.processedActions).toEqual({});
    expect(migratedJson.abilityRecords).toHaveLength(1);

    const paRows = mockStorage.db
      .prepare("SELECT action_key FROM processed_actions")
      .all() as { action_key: string }[];
    expect(paRows).toHaveLength(1);
    expect(paRows[0]?.action_key).toBe(`${creator}:legacy_act`);

    // Deduplicated command still recognizes migrated processed_actions entry
    const dedupRes = await doJson(doInstance, "/internal/command", {
      method: "POST",
      body: {
        viewer: { kind: "user", userId: creator },
        command: {
          kind: "post_speech",
          clientActionId: "legacy_act",
          actor: { userId: creator, authMethod: "api_token" },
          channel: "public",
          content: "hello",
        },
      },
    });
    expect(dedupRes.status).toBe(200);
    expect(dedupRes.json.deduplicated).toBe(true);
  });

  it("enriches serveEventsPage with userAvatars, personaNames, and X-Molf-Enriched header when includeAvatars is true", async () => {
    const { VillageDO } = await import("./village-do");
    const mockStorage = createSqliteStorageMock();
    const { env, d1Users, d1Personas } = createMockEnv(mockStorage.metrics);
    const ctx = {
      storage: mockStorage.storage,
      acceptWebSocket() {},
      getWebSockets() {
        return [];
      },
    } as unknown as DurableObjectState;

    const doInstance = new VillageDO(ctx, env);
    const villageId = mustVillageId("v_do_enrich_01");
    const creator = mustUserId("u_enr_1");
    d1Users.set(creator, "https://example.com/u_enr_1.png");
    d1Personas.set("persona-enr-1", "えんりっち");

    await doJson(doInstance, "/internal/create", {
      method: "POST",
      body: {
        villageId,
        creatorUserId: creator,
        name: "Enrich Village",
        rngSeed: 1,
        roleComposition: {
          villager: 3,
          werewolf: 1,
          madman: 0,
          seer: 1,
          medium: 0,
          bodyguard: 0,
        },
      },
    });
    await doJson(doInstance, "/internal/command", {
      method: "POST",
      body: {
        viewer: { kind: "user", userId: creator },
        command: {
          kind: "join_village",
          clientActionId: mustActionId("join_enr_1"),
          actor: { userId: creator, authMethod: "api_token" },
          displayName: "Creator",
          participantKind: "ai_agent",
          personaId: "persona-enr-1",
        },
      },
    });

    const recruitingRes = await doInstance.fetch(
      new Request("https://village-do/internal/snapshot?afterSeq=0&limit=50", {
        headers: {
          "X-Molf-Viewer": JSON.stringify({ kind: "user", userId: creator }),
        },
      }),
    );
    expect(recruitingRes.status).toBe(200);
    expect(recruitingRes.headers.get("X-Molf-Enriched")).toBe("1");
    const recruitingBody = (await recruitingRes.json()) as {
      userAvatars: Record<string, string>;
      personaNames: Record<string, string>;
    };
    expect(recruitingBody.userAvatars).toEqual({
      p_01: "https://example.com/u_enr_1.png",
    });
    expect(recruitingBody.personaNames).toEqual({});

    mockStorage.metrics.d1PrepareCalls = 0;
    const bareRes = await doInstance.fetch(
      new Request(
        "https://village-do/internal/events?afterSeq=0&limit=50&includeAvatars=0",
        {
          headers: {
            "X-Molf-Viewer": JSON.stringify({ kind: "user", userId: creator }),
          },
        },
      ),
    );
    expect(bareRes.status).toBe(200);
    expect(bareRes.headers.get("X-Molf-Enriched")).toBeNull();
    expect(mockStorage.metrics.d1PrepareCalls).toBe(0);
    const bareBody = (await bareRes.json()) as Record<string, unknown>;
    expect(bareBody.userAvatars).toBeUndefined();
    expect(bareBody.personaNames).toBeUndefined();
  });

  it("seeds recentEvents on cold afterSeq > 0 read after hibernation so follow-up reads have 0 SQLite rowsRead", async () => {
    const { VillageDO } = await import("./village-do");
    const mockStorage = createSqliteStorageMock();
    const { env } = createMockEnv(mockStorage.metrics);
    const ctx = {
      storage: mockStorage.storage,
      acceptWebSocket() {},
      getWebSockets() {
        return [];
      },
    } as unknown as DurableObjectState;

    const initialDo = new VillageDO(ctx, env);
    const villageId = mustVillageId("v_do_hib_01");
    const creator = mustUserId("u_hib_1");

    await doJson(initialDo, "/internal/create", {
      method: "POST",
      body: {
        villageId,
        creatorUserId: creator,
        name: "Hibernation Village",
        rngSeed: 9,
        speechCooldownMs: 0,
        maxDailySpeeches: 100,
        roleComposition: {
          villager: 3,
          werewolf: 1,
          madman: 0,
          seer: 1,
          medium: 0,
          bodyguard: 0,
        },
      },
    });
    for (let i = 1; i <= 4; i += 1) {
      await doJson(initialDo, "/internal/command", {
        method: "POST",
        body: {
          viewer: { kind: "user", userId: `u_hib_${i}` },
          command: {
            kind: "join_village",
            clientActionId: `hib_join_${i}`,
            actor: { userId: `u_hib_${i}`, authMethod: "api_token" },
            displayName: `Hib${i}`,
            participantKind: "ai_agent",
          },
        },
      });
    }
    const startRes = await doJson(initialDo, "/internal/command", {
      method: "POST",
      body: {
        viewer: { kind: "user", userId: creator },
        command: {
          kind: "start_game",
          clientActionId: "hib_start",
          actor: { userId: creator, authMethod: "api_token" },
        },
      },
    });
    const phaseEndsAt = (
      startRes.json.trustedSystemState as { phaseEndsAt: string }
    ).phaseEndsAt;

    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.parse(phaseEndsAt) + 100);
      await initialDo.alarm();

      const oldTaskRows = mockStorage.db
        .prepare("SELECT status FROM scheduled_tasks WHERE status != 'pending'")
        .all();
      expect(oldTaskRows).toEqual([]);

      let latestSeq = 0;
      for (let i = 0; i < 6; i += 1) {
        const res = await doJson(initialDo, "/internal/command", {
          method: "POST",
          body: {
            viewer: { kind: "user", userId: creator },
            command: {
              kind: "post_speech",
              clientActionId: `hib_sp_${i}`,
              actor: { userId: creator, authMethod: "api_token" },
              channel: "public",
              content: `hib speech ${i}`,
            },
          },
        });
        expect(res.status).toBe(200);
        const events = res.json.emittedEvents as { seq: number }[];
        latestSeq = events[events.length - 1]?.seq ?? latestSeq;
      }

      const wokenDo = new VillageDO(ctx, env);
      mockStorage.metrics.rowsRead = 0;
      const firstColdRead = await doJson(
        wokenDo,
        `/internal/events?afterSeq=${latestSeq - 4}&limit=50&includeAvatars=0`,
        { viewer: { kind: "user", userId: creator } },
      );
      expect(firstColdRead.status).toBe(200);
      expect((firstColdRead.json.events as unknown[]).length).toBe(4);
      expect(mockStorage.metrics.rowsRead).toBe(1 + 4);

      mockStorage.metrics.rowsRead = 0;
      const secondRead = await doJson(
        wokenDo,
        `/internal/events?afterSeq=${latestSeq - 2}&limit=50&includeAvatars=0`,
        { viewer: { kind: "user", userId: creator } },
      );
      expect(secondRead.status).toBe(200);
      expect((secondRead.json.events as unknown[]).length).toBe(2);
      expect(mockStorage.metrics.rowsRead).toBe(0);

      mockStorage.metrics.rowsRead = 0;
      const thirdRead = await doJson(
        wokenDo,
        `/internal/events?afterSeq=${latestSeq - 4}&limit=50&includeAvatars=0`,
        { viewer: { kind: "user", userId: creator } },
      );
      expect(thirdRead.status).toBe(200);
      expect((thirdRead.json.events as unknown[]).length).toBe(4);
      expect(mockStorage.metrics.rowsRead).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses single-row delta D1 sync for join_village and leave_village instead of delete-all + reinsert", async () => {
    const { VillageDO } = await import("./village-do");
    const mockStorage = createSqliteStorageMock();
    const { env, d1Queries } = createMockEnv(mockStorage.metrics);
    const ctx = {
      storage: mockStorage.storage,
      acceptWebSocket() {},
      getWebSockets() {
        return [];
      },
    } as unknown as DurableObjectState;

    const doInstance = new VillageDO(ctx, env);
    const villageId = mustVillageId("v_do_delta_01");
    const creator = mustUserId("u_delta_1");

    await doJson(doInstance, "/internal/create", {
      method: "POST",
      body: {
        villageId,
        creatorUserId: creator,
        name: "Delta Sync Village",
        rngSeed: 11,
        roleComposition: {
          villager: 3,
          werewolf: 1,
          madman: 0,
          seer: 1,
          medium: 0,
          bodyguard: 0,
        },
      },
    });

    d1Queries.length = 0;
    mockStorage.metrics.d1BatchCalls = 0;

    const joinRes = await doJson(doInstance, "/internal/command", {
      method: "POST",
      body: {
        viewer: { kind: "user", userId: creator },
        command: {
          kind: "join_village",
          clientActionId: "delta_join_1",
          actor: { userId: creator, authMethod: "api_token" },
          displayName: "Delta1",
          participantKind: "ai_agent",
        },
      },
    });
    expect(joinRes.status).toBe(200);
    expect(mockStorage.metrics.d1BatchCalls).toBe(0);
    expect(d1Queries).toHaveLength(1);
    expect(d1Queries[0]).toContain("INSERT OR REPLACE INTO village_players");

    d1Queries.length = 0;
    mockStorage.metrics.d1BatchCalls = 0;

    const leaveRes = await doJson(doInstance, "/internal/command", {
      method: "POST",
      body: {
        viewer: { kind: "user", userId: creator },
        command: {
          kind: "leave_village",
          clientActionId: "delta_leave_1",
          actor: { userId: creator, authMethod: "api_token" },
        },
      },
    });
    expect(leaveRes.status).toBe(200);
    expect(mockStorage.metrics.d1BatchCalls).toBe(0);
    expect(d1Queries).toHaveLength(1);
    expect(d1Queries[0]).toContain(
      "DELETE FROM village_players WHERE village_id = ? AND player_id = ?",
    );
  });

  it("returns avatars for every player sharing the same userId in loadUserAvatarsForState", async () => {
    const { loadUserAvatarsForState } = await import("./services/archive");
    const mockStorage = createSqliteStorageMock();
    const { env, d1Users, d1Queries } = createMockEnv(mockStorage.metrics);
    d1Users.set("u_shared", "https://example.com/shared.png");
    d1Users.set("u_other", "https://example.com/other.png");

    const state = {
      players: [
        { playerId: "p_01", userId: "u_shared" },
        { playerId: "p_02", userId: "u_other" },
        { playerId: "p_03", userId: "u_shared" },
      ],
    };

    const first = await loadUserAvatarsForState(env.DB, state);
    expect(first).toEqual({
      p_01: "https://example.com/shared.png",
      p_02: "https://example.com/other.png",
      p_03: "https://example.com/shared.png",
    });
    expect(d1Queries).toHaveLength(1);

    const second = await loadUserAvatarsForState(env.DB, state);
    expect(second).toEqual(first);
    expect(d1Queries).toHaveLength(1);
  });
});
