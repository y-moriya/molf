import type { CampId, VillageState } from "@molf/engine";
import type { ArchiveSummary } from "../env";
import { parseGameEventEnvelope, parseJsonUnknown } from "../validation";

export interface ArchiveEventMeta {
  readonly winner: CampId | null;
  readonly winReason: string | null;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly eventCount: number;
}

export function extractArchiveFromRawEvents(
  sql: SqlStorage,
  archivedAt: string,
): {
  readonly jsonl: string;
  readonly meta: ArchiveEventMeta;
} {
  const rows = sql
    .exec<{ envelope_json: string }>(
      "SELECT envelope_json FROM events ORDER BY seq ASC",
    )
    .toArray();

  let winner: CampId | null = null;
  let winReason: string | null = null;
  let createdAt = archivedAt;
  let startedAt: string | null = null;
  let endedAt: string | null = null;

  const lines: string[] = new Array<string>(rows.length);
  for (let i = 0; i < rows.length; i += 1) {
    const rawJson = rows[i]?.envelope_json;
    if (rawJson === undefined) {
      throw new Error("Corrupted event envelope in DO SQLite");
    }
    lines[i] = rawJson;
    if (
      rawJson.includes('"village_created"') ||
      rawJson.includes('"game_started"') ||
      rawJson.includes('"game_ended"')
    ) {
      const envelope = parseGameEventEnvelope(parseJsonUnknown(rawJson));
      if (envelope === null) {
        throw new Error("Corrupted event envelope in DO SQLite");
      }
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
  }

  return {
    jsonl: lines.length > 0 ? `${lines.join("\n")}\n` : "",
    meta: {
      winner,
      winReason,
      createdAt,
      startedAt,
      endedAt,
      eventCount: rows.length,
    },
  };
}

export function buildArchiveSummaryFromMeta(
  state: VillageState,
  meta: ArchiveEventMeta,
  archivedAt: string,
): ArchiveSummary {
  return {
    villageId: state.villageId,
    creatorUserId: state.creatorUserId,
    config: state.config,
    status: state.status,
    phase: state.phase,
    dayNumber: state.dayNumber,
    winner: meta.winner,
    winReason: meta.winReason,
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
    eventCount: meta.eventCount,
    lastSeq: state.nextSeq - 1,
    createdAt: meta.createdAt,
    startedAt: meta.startedAt,
    endedAt: meta.endedAt,
    archivedAt,
  };
}

export async function writeArchiveObjectsToR2(
  bucket: R2Bucket,
  r2Prefix: string,
  jsonl: string,
  summary: ArchiveSummary,
): Promise<void> {
  await Promise.all([
    bucket.put(`${r2Prefix}/events.jsonl`, jsonl, {
      httpMetadata: { contentType: "application/x-ndjson" },
    }),
    bucket.put(`${r2Prefix}/summary.json`, JSON.stringify(summary), {
      httpMetadata: { contentType: "application/json" },
    }),
  ]);
}
