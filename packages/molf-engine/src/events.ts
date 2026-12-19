import type {
  AbilityHistoryRecord,
  DailyHistoryEntry,
  EventPhase,
  GameEvent,
  GameEventEnvelope,
  VillageId,
  VillageState,
  VisibilityScope,
} from "./types";
import { makeEventSeq } from "./types";

export interface EventBuffer {
  readonly occurredAt: string;
  readonly emitted: GameEventEnvelope[];
  readonly nextSeq: number;
  push(
    visibility: VisibilityScope,
    payload: GameEvent,
    phase?: EventPhase,
    dayNumber?: number,
  ): void;
}

export function buildEventEnvelope(params: {
  readonly seq: number;
  readonly villageId: VillageId;
  readonly occurredAt: string;
  readonly phase: EventPhase;
  readonly dayNumber: number;
  readonly visibility: VisibilityScope;
  readonly payload: GameEvent;
}): GameEventEnvelope {
  return {
    seq: makeEventSeq(params.seq),
    villageId: params.villageId,
    occurredAt: params.occurredAt,
    phase: params.phase,
    dayNumber: params.dayNumber,
    visibility: params.visibility,
    payload: params.payload,
  };
}

export function createEventBuffer(
  state: VillageState,
  nowMs: number,
  defaultPhase: EventPhase,
  defaultDayNumber: number = state.dayNumber,
): EventBuffer {
  const occurredAt = new Date(nowMs).toISOString();
  let currentSeq = state.nextSeq;
  const emitted: GameEventEnvelope[] = [];

  return {
    occurredAt,
    emitted,
    get nextSeq(): number {
      return currentSeq;
    },
    push(
      visibility: VisibilityScope,
      payload: GameEvent,
      phase: EventPhase = defaultPhase,
      dayNumber: number = defaultDayNumber,
    ): void {
      const envelope = buildEventEnvelope({
        seq: currentSeq,
        villageId: state.villageId,
        occurredAt,
        phase,
        dayNumber,
        visibility,
        payload,
      });
      currentSeq += 1;
      emitted.push(envelope);
    },
  };
}

export function upsertGuardAbilityRecord(
  records: readonly AbilityHistoryRecord[],
  record: AbilityHistoryRecord,
): AbilityHistoryRecord[] {
  const idx = records.findIndex(
    (entry) =>
      entry.dayNumber === record.dayNumber &&
      entry.actorPlayerId === record.actorPlayerId &&
      entry.kind === "guard",
  );
  if (idx >= 0) {
    return records.map((entry, i) => (i === idx ? record : entry));
  }
  return [...records, record];
}

export function upsertDailyHistory(
  history: readonly DailyHistoryEntry[],
  dayNumber: number,
  updater: (existing: DailyHistoryEntry | null) => DailyHistoryEntry,
): readonly DailyHistoryEntry[] {
  let found = false;
  const next = history.map((entry) => {
    if (entry.dayNumber === dayNumber) {
      found = true;
      return updater(entry);
    }
    return entry;
  });
  if (!found) {
    next.push(updater(null));
  }
  return next;
}
