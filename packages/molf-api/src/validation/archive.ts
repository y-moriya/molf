import {
  type ArchivePlayerSummary,
  type ArchiveSummary,
  type CampId,
  type GameEventEnvelope,
  type PlayerState,
  parseUserId,
  parseVillageId,
  type VillageState,
} from "@molf/engine";
import {
  isNonNegativeSafeInt,
  isPlainObject,
  parseArchivePlayerSummary,
  parseCampId,
  parseDailyHistoryArray,
  parseEventPhase,
  parseJsonUnknown,
  parseVillageConfig,
  parseVillageStatusValue,
} from "./common";
import { parseGameEventEnvelope } from "./persistence";

export function parseArchiveSummary(raw: unknown): ArchiveSummary | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.villageId !== "string" ||
    typeof raw.creatorUserId !== "string" ||
    !isNonNegativeSafeInt(raw.dayNumber) ||
    !isNonNegativeSafeInt(raw.eventCount) ||
    !isNonNegativeSafeInt(raw.lastSeq) ||
    typeof raw.createdAt !== "string" ||
    typeof raw.archivedAt !== "string" ||
    !Array.isArray(raw.players)
  ) {
    return null;
  }
  const villageId = parseVillageId(raw.villageId);
  const creatorUserId = parseUserId(raw.creatorUserId);
  const config = parseVillageConfig(raw.config);
  const status = parseVillageStatusValue(raw.status);
  const phase = parseEventPhase(raw.phase);
  const dailyHistory = parseDailyHistoryArray(raw.dailyHistory);
  if (
    villageId === null ||
    creatorUserId === null ||
    config === null ||
    status === null ||
    phase === null ||
    dailyHistory === null
  ) {
    return null;
  }
  let winner: CampId | null = null;
  if (raw.winner !== null) {
    winner = parseCampId(raw.winner);
    if (winner === null) {
      return null;
    }
  }
  if (raw.winReason !== null && typeof raw.winReason !== "string") {
    return null;
  }
  if (raw.startedAt !== null && typeof raw.startedAt !== "string") {
    return null;
  }
  if (raw.endedAt !== null && typeof raw.endedAt !== "string") {
    return null;
  }
  const players: ArchivePlayerSummary[] = [];
  for (const item of raw.players) {
    const parsed = parseArchivePlayerSummary(item);
    if (parsed === null) {
      return null;
    }
    players.push(parsed);
  }
  return {
    villageId,
    creatorUserId,
    config,
    status,
    phase,
    dayNumber: raw.dayNumber,
    winner,
    winReason: raw.winReason,
    players,
    dailyHistory,
    eventCount: raw.eventCount,
    lastSeq: raw.lastSeq,
    createdAt: raw.createdAt,
    startedAt: raw.startedAt,
    endedAt: raw.endedAt,
    archivedAt: raw.archivedAt,
  };
}

export function parseEventsJsonl(
  text: string,
): readonly GameEventEnvelope[] | null {
  const lines = text.split("\n");
  const events: GameEventEnvelope[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const parsed = parseGameEventEnvelope(parseJsonUnknown(trimmed));
    if (parsed === null) {
      return null;
    }
    events.push(parsed);
  }
  return events;
}

export function reconstructStateFromArchive(
  summary: ArchiveSummary,
  events: readonly GameEventEnvelope[],
): VillageState {
  const players: PlayerState[] = summary.players.map((p) => ({
    playerId: p.playerId,
    userId: p.userId,
    personaId: p.personaId,
    displayName: p.displayName,
    participantKind: p.participantKind,
    isDummy: p.isDummy,
    alive: p.alive,
    role: p.role,
    hopeRole: p.hopeRole,
    dailySpeechCount: 0,
    lastSpeechAtMs: null,
  }));
  return {
    villageId: summary.villageId,
    creatorUserId: summary.creatorUserId,
    config: summary.config,
    status: summary.status,
    phase: summary.phase,
    dayNumber: summary.dayNumber,
    phaseEndsAtMs: null,
    rngState: 0,
    nextSeq: summary.lastSeq + 1,
    nextPlayerIndex: players.length,
    players,
    votes: {},
    nightActions: {},
    dailyHistory: summary.dailyHistory,
    events,
    processedActions: {},
  };
}
