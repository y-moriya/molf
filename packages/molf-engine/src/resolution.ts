import { findPlayerById } from "./helpers";
import { pickOne } from "./rng";
import { evaluateWinner, ROLE_METADATA } from "./roles";
import type {
  AbilityHistoryRecord,
  CampId,
  DailyHistoryEntry,
  EventPhase,
  GameEvent,
  GameEventEnvelope,
  LatestVoteTally,
  PlayerId,
  PlayerState,
  VillageId,
  VillageState,
  VisibilityScope,
} from "./types";
import { makeEventSeq } from "./types";

export interface ResolutionOutput {
  readonly state: VillageState;
  readonly emittedEvents: readonly GameEventEnvelope[];
}

interface EventBuffer {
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

function createEventBuffer(
  state: VillageState,
  nowMs: number,
  defaultPhase: EventPhase,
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
      dayNumber: number = state.dayNumber,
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

function toNonEmptyArray<T>(items: readonly T[]): readonly [T, ...T[]] | null {
  const first = items[0];
  if (first === undefined) {
    return null;
  }
  return [first, ...items.slice(1)];
}

function upsertDailyHistory(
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

function gameEndReason(winner: CampId): string {
  return winner === "villager"
    ? "すべての人狼が追放されました"
    : "人狼の数が村人以上になりました";
}

function buildRevealedRoles(players: readonly PlayerState[]): readonly {
  readonly playerId: PlayerId;
  readonly role: NonNullable<PlayerState["role"]>;
  readonly alive: boolean;
}[] {
  const revealed: {
    readonly playerId: PlayerId;
    readonly role: NonNullable<PlayerState["role"]>;
    readonly alive: boolean;
  }[] = [];
  for (const player of players) {
    if (player.role !== null) {
      revealed.push({
        playerId: player.playerId,
        role: player.role,
        alive: player.alive,
      });
    }
  }
  return revealed;
}

function resolveNightTargetOrFallback(
  state: VillageState,
  actorId: PlayerId,
  actionKind: "fortune" | "guard",
  rngState: number,
): {
  readonly target: PlayerState | null;
  readonly isFallback: boolean;
  readonly rngState: number;
} {
  const submitted = state.nightActions[actorId];
  if (
    submitted !== undefined &&
    submitted.actionKind === actionKind &&
    submitted.targetPlayerId !== actorId
  ) {
    const candidate = findPlayerById(state.players, submitted.targetPlayerId);
    if (candidate?.alive) {
      return { target: candidate, isFallback: false, rngState };
    }
  }
  const candidates = toNonEmptyArray(
    state.players.filter((p) => p.alive && p.playerId !== actorId),
  );
  if (candidates !== null) {
    const [picked, nextRng] = pickOne(rngState, candidates);
    return { target: picked, isFallback: true, rngState: nextRng };
  }
  return { target: null, isFallback: false, rngState };
}

function resolvePluralityTarget(
  entries: Iterable<readonly [PlayerId, number]>,
  rngState: number,
): { readonly targetId: PlayerId | null; readonly rngState: number } {
  let maxVotes = 0;
  const collected: (readonly [PlayerId, number])[] = [];
  for (const entry of entries) {
    collected.push(entry);
    if (entry[1] > maxVotes) {
      maxVotes = entry[1];
    }
  }
  const topTargets: PlayerId[] = [];
  for (const [targetId, count] of collected) {
    if (count === maxVotes) {
      topTargets.push(targetId);
    }
  }
  const nonEmptyTop = toNonEmptyArray(topTargets);
  if (nonEmptyTop === null) {
    return { targetId: null, rngState };
  }
  const [picked, nextRng] = pickOne(rngState, nonEmptyTop);
  return { targetId: picked, rngState: nextRng };
}

function resolveSeerFortunes(
  state: VillageState,
  initialRngState: number,
  buffer: EventBuffer,
  nextAbilityRecords: AbilityHistoryRecord[] | undefined,
): number {
  let rngState = initialRngState;
  for (const player of state.players) {
    if (!player.alive || player.role !== "seer") {
      continue;
    }
    const resolved = resolveNightTargetOrFallback(
      state,
      player.playerId,
      "fortune",
      rngState,
    );
    rngState = resolved.rngState;
    const target = resolved.target;
    if (target !== null && target.role !== null) {
      const speciesResult = ROLE_METADATA[target.role].speciesResult;
      buffer.push(
        { kind: "player", playerId: player.playerId },
        {
          kind: "fortune_result",
          seerPlayerId: player.playerId,
          targetPlayerId: target.playerId,
          result: speciesResult,
        },
      );
      nextAbilityRecords?.push({
        dayNumber: state.dayNumber,
        actorPlayerId: player.playerId,
        kind: "fortune",
        targetPlayerId: target.playerId,
        result: speciesResult,
      });
    }
  }
  return rngState;
}

function resolveWolfAttack(
  state: VillageState,
  initialRngState: number,
  buffer: EventBuffer,
): { readonly attackTargetId: PlayerId | null; readonly rngState: number } {
  let rngState = initialRngState;
  let attackTargetId: PlayerId | null = null;

  if (state.dayNumber === 1) {
    for (const player of state.players) {
      if (player.isDummy && player.alive) {
        attackTargetId = player.playerId;
        break;
      }
    }
    return { attackTargetId, rngState };
  }

  const aliveWolves = state.players.filter(
    (p) => p.alive && p.role === "werewolf",
  );
  const voteCounts = new Map<PlayerId, number>();
  const firstVoter = new Map<PlayerId, PlayerId>();

  for (const wolf of aliveWolves) {
    const submitted = state.nightActions[wolf.playerId];
    if (submitted === undefined || submitted.actionKind !== "attack") {
      continue;
    }
    const candidate = findPlayerById(state.players, submitted.targetPlayerId);
    if (
      candidate === null ||
      !candidate.alive ||
      candidate.role === "werewolf"
    ) {
      continue;
    }
    voteCounts.set(
      candidate.playerId,
      (voteCounts.get(candidate.playerId) ?? 0) + 1,
    );
    if (!firstVoter.has(candidate.playerId)) {
      firstVoter.set(candidate.playerId, wolf.playerId);
    }
  }

  let selectedByPlayerId: PlayerId | null = null;
  if (voteCounts.size > 0) {
    const plurality = resolvePluralityTarget(voteCounts.entries(), rngState);
    rngState = plurality.rngState;
    if (plurality.targetId !== null) {
      attackTargetId = plurality.targetId;
      selectedByPlayerId = firstVoter.get(plurality.targetId) ?? null;
    }
  } else {
    const nonWolves = toNonEmptyArray(
      state.players.filter((p) => p.alive && p.role !== "werewolf"),
    );
    const firstWolf = aliveWolves[0];
    if (nonWolves !== null && firstWolf !== undefined) {
      const [picked, nextRng] = pickOne(rngState, nonWolves);
      rngState = nextRng;
      attackTargetId = picked.playerId;
      selectedByPlayerId = firstWolf.playerId;
    }
  }

  if (attackTargetId !== null && selectedByPlayerId !== null) {
    buffer.push(
      { kind: "wolves" },
      {
        kind: "wolf_attack_selected",
        selectedByPlayerId,
        targetPlayerId: attackTargetId,
      },
    );
  }

  return { attackTargetId, rngState };
}

function resolveBodyguardProtections(
  state: VillageState,
  initialRngState: number,
  buffer: EventBuffer,
  initialAbilityRecords: AbilityHistoryRecord[] | undefined,
): {
  readonly protectedIds: ReadonlySet<PlayerId>;
  readonly rngState: number;
  readonly nextAbilityRecords: AbilityHistoryRecord[] | undefined;
} {
  let rngState = initialRngState;
  let nextAbilityRecords = initialAbilityRecords;
  const protectedIds = new Set<PlayerId>();

  if (state.dayNumber < 2) {
    return { protectedIds, rngState, nextAbilityRecords };
  }

  for (const player of state.players) {
    if (!player.alive || player.role !== "bodyguard") {
      continue;
    }
    const resolved = resolveNightTargetOrFallback(
      state,
      player.playerId,
      "guard",
      rngState,
    );
    rngState = resolved.rngState;
    if (resolved.target !== null) {
      const guardTargetId = resolved.target.playerId;
      protectedIds.add(guardTargetId);
      if (resolved.isFallback) {
        buffer.push(
          { kind: "player", playerId: player.playerId },
          {
            kind: "guard_submitted",
            bodyguardPlayerId: player.playerId,
            targetPlayerId: guardTargetId,
          },
        );
        if (nextAbilityRecords !== undefined) {
          nextAbilityRecords = upsertGuardAbilityRecord(nextAbilityRecords, {
            dayNumber: state.dayNumber,
            actorPlayerId: player.playerId,
            kind: "guard",
            targetPlayerId: guardTargetId,
          });
        }
      }
    }
  }

  return { protectedIds, rngState, nextAbilityRecords };
}

function buildDayDigest(params: {
  readonly state: VillageState;
  readonly updatedPlayers: readonly PlayerState[];
  readonly updatedHistory: readonly DailyHistoryEntry[];
  readonly victimPlayerIds: readonly PlayerId[];
}): Extract<GameEvent, { readonly kind: "day_digest" }> {
  const { state, updatedPlayers, updatedHistory, victimPlayerIds } = params;
  const dayHistoryEntry = updatedHistory.find(
    (entry) => entry.dayNumber === state.dayNumber,
  );
  const matchingTally =
    state.latestVoteTally !== undefined &&
    state.latestVoteTally.dayNumber === state.dayNumber
      ? state.latestVoteTally
      : null;

  let voteTalliedEvent: GameEventEnvelope | undefined;
  if (matchingTally === null) {
    for (let i = state.events.length - 1; i >= 0; i -= 1) {
      const event = state.events[i];
      if (
        event !== undefined &&
        event.dayNumber === state.dayNumber &&
        event.payload.kind === "vote_tallied"
      ) {
        voteTalliedEvent = event;
        break;
      }
    }
  }

  const digestVoteCounts =
    matchingTally !== null
      ? matchingTally.counts
      : voteTalliedEvent !== undefined &&
          voteTalliedEvent.payload.kind === "vote_tallied"
        ? voteTalliedEvent.payload.counts
        : [];
  const digestVoteBallots =
    matchingTally !== null
      ? matchingTally.ballots
      : voteTalliedEvent !== undefined &&
          voteTalliedEvent.payload.kind === "vote_tallied"
        ? voteTalliedEvent.payload.ballots
        : [];

  return {
    kind: "day_digest",
    dayNumber: state.dayNumber,
    executedPlayerId:
      dayHistoryEntry !== undefined ? dayHistoryEntry.executedPlayerId : null,
    victimPlayerIds,
    voteCounts: digestVoteCounts,
    voteBallots: digestVoteBallots,
    alivePlayerIds: updatedPlayers
      .filter((p) => p.alive)
      .map((p) => p.playerId),
  };
}

function finalizePhaseOrEndGame(params: {
  readonly state: VillageState;
  readonly nowMs: number;
  readonly rngState: number;
  readonly updatedPlayers: readonly PlayerState[];
  readonly updatedHistory: readonly DailyHistoryEntry[];
  readonly nextAbilityRecords: readonly AbilityHistoryRecord[] | undefined;
  readonly latestVoteTally: LatestVoteTally | undefined;
  readonly fromPhase: "night" | "vote";
  readonly toPhase: "day" | "night";
  readonly nextDayNumber: number;
  readonly nextPhaseDurationMs: number;
  readonly buffer: EventBuffer;
}): ResolutionOutput {
  const {
    state,
    nowMs,
    rngState,
    updatedPlayers,
    updatedHistory,
    nextAbilityRecords,
    latestVoteTally,
    fromPhase,
    toPhase,
    nextDayNumber,
    nextPhaseDurationMs,
    buffer,
  } = params;

  const winner = evaluateWinner(updatedPlayers);
  if (winner !== null) {
    buffer.push(
      { kind: "public" },
      {
        kind: "game_ended",
        winner,
        reason: gameEndReason(winner),
        revealedRoles: buildRevealedRoles(updatedPlayers),
      },
      "epilogue",
      state.dayNumber,
    );

    const nextState: VillageState = {
      ...state,
      status: "epilogue",
      phase: "epilogue",
      phaseEndsAtMs: null,
      rngState,
      nextSeq: buffer.nextSeq,
      players: updatedPlayers,
      votes: {},
      nightActions: {},
      dailyHistory: updatedHistory,
      events: [...state.events, ...buffer.emitted],
      ...(nextAbilityRecords !== undefined
        ? { abilityRecords: nextAbilityRecords }
        : {}),
      latestVoteTally,
    };
    return { state: nextState, emittedEvents: buffer.emitted };
  }

  const nextPhaseEndsAtMs = nowMs + nextPhaseDurationMs;
  buffer.push(
    { kind: "public" },
    {
      kind: "phase_changed",
      fromPhase,
      toPhase,
      dayNumber: nextDayNumber,
      phaseEndsAt: new Date(nextPhaseEndsAtMs).toISOString(),
    },
    toPhase,
    nextDayNumber,
  );

  const nextState: VillageState = {
    ...state,
    phase: toPhase,
    dayNumber: nextDayNumber,
    phaseEndsAtMs: nextPhaseEndsAtMs,
    rngState,
    nextSeq: buffer.nextSeq,
    players: updatedPlayers,
    votes: {},
    nightActions: {},
    dailyHistory: updatedHistory,
    events: [...state.events, ...buffer.emitted],
    ...(nextAbilityRecords !== undefined
      ? { abilityRecords: nextAbilityRecords }
      : {}),
    latestVoteTally,
  };

  return { state: nextState, emittedEvents: buffer.emitted };
}

export function resolveNight(
  state: VillageState,
  nowMs: number,
): ResolutionOutput {
  const buffer = createEventBuffer(state, nowMs, "night");
  let rngState = state.rngState;
  let nextAbilityRecords: AbilityHistoryRecord[] | undefined =
    state.abilityRecords !== undefined ? [...state.abilityRecords] : undefined;

  rngState = resolveSeerFortunes(state, rngState, buffer, nextAbilityRecords);

  const attack = resolveWolfAttack(state, rngState, buffer);
  rngState = attack.rngState;

  const protection = resolveBodyguardProtections(
    state,
    rngState,
    buffer,
    nextAbilityRecords,
  );
  rngState = protection.rngState;
  nextAbilityRecords = protection.nextAbilityRecords;

  const victimPlayerIds: PlayerId[] =
    attack.attackTargetId !== null &&
    !protection.protectedIds.has(attack.attackTargetId)
      ? [attack.attackTargetId]
      : [];

  const updatedPlayers: PlayerState[] = state.players.map((player) => {
    const killed = victimPlayerIds.includes(player.playerId);
    return {
      ...player,
      alive: killed ? false : player.alive,
      dailySpeechCount: 0,
      lastSpeechAtMs: null,
    };
  });

  buffer.push(
    { kind: "public" },
    {
      kind: "night_victims_revealed",
      victimPlayerIds,
    },
  );

  const updatedHistory = upsertDailyHistory(
    state.dailyHistory,
    state.dayNumber,
    (existing) => ({
      dayNumber: state.dayNumber,
      executedPlayerId: existing !== null ? existing.executedPlayerId : null,
      victimPlayerIds,
    }),
  );

  buffer.push(
    { kind: "public" },
    buildDayDigest({
      state,
      updatedPlayers,
      updatedHistory,
      victimPlayerIds,
    }),
  );

  return finalizePhaseOrEndGame({
    state,
    nowMs,
    rngState,
    updatedPlayers,
    updatedHistory,
    nextAbilityRecords,
    latestVoteTally: undefined,
    fromPhase: "night",
    toPhase: "day",
    nextDayNumber: state.dayNumber + 1,
    nextPhaseDurationMs: state.config.dayDurationMs,
    buffer,
  });
}

export function resolveDay(
  state: VillageState,
  nowMs: number,
): ResolutionOutput {
  const occurredAt = new Date(nowMs).toISOString();
  const nextPhaseEndsAtMs = nowMs + state.config.voteDurationMs;
  const envelope = buildEventEnvelope({
    seq: state.nextSeq,
    villageId: state.villageId,
    occurredAt,
    phase: "vote",
    dayNumber: state.dayNumber,
    visibility: { kind: "public" },
    payload: {
      kind: "phase_changed",
      fromPhase: "day",
      toPhase: "vote",
      dayNumber: state.dayNumber,
      phaseEndsAt: new Date(nextPhaseEndsAtMs).toISOString(),
    },
  });

  const nextState: VillageState = {
    ...state,
    phase: "vote",
    phaseEndsAtMs: nextPhaseEndsAtMs,
    nextSeq: state.nextSeq + 1,
    votes: {},
    events: [...state.events, envelope],
  };

  return { state: nextState, emittedEvents: [envelope] };
}

export function resolveVote(
  state: VillageState,
  nowMs: number,
): ResolutionOutput {
  const buffer = createEventBuffer(state, nowMs, "vote");
  let rngState = state.rngState;
  const nextAbilityRecords: AbilityHistoryRecord[] | undefined =
    state.abilityRecords !== undefined ? [...state.abilityRecords] : undefined;

  const alivePlayers = state.players.filter((p) => p.alive);
  const ballots: {
    readonly voterPlayerId: PlayerId;
    readonly targetPlayerId: PlayerId;
  }[] = [];
  const countsMap = new Map<PlayerId, number>();

  for (const voter of alivePlayers) {
    let targetId: PlayerId | null = null;
    const submittedTarget = state.votes[voter.playerId];
    if (submittedTarget !== undefined && submittedTarget !== voter.playerId) {
      const candidate = findPlayerById(alivePlayers, submittedTarget);
      if (candidate !== null) {
        targetId = candidate.playerId;
      }
    }
    if (targetId === null) {
      const candidates = toNonEmptyArray(
        alivePlayers.filter((p) => p.playerId !== voter.playerId),
      );
      if (candidates !== null) {
        const [picked, nextRng] = pickOne(rngState, candidates);
        rngState = nextRng;
        targetId = picked.playerId;
      }
    }
    if (targetId !== null) {
      ballots.push({
        voterPlayerId: voter.playerId,
        targetPlayerId: targetId,
      });
      countsMap.set(targetId, (countsMap.get(targetId) ?? 0) + 1);
    }
  }

  const counts: {
    readonly targetPlayerId: PlayerId;
    readonly count: number;
  }[] = [];
  for (const player of alivePlayers) {
    const count = countsMap.get(player.playerId);
    if (count !== undefined && count > 0) {
      counts.push({ targetPlayerId: player.playerId, count });
    }
  }

  buffer.push(
    { kind: "public" },
    {
      kind: "vote_tallied",
      counts,
      ballots,
    },
  );

  const plurality = resolvePluralityTarget(
    counts.map((entry) => [entry.targetPlayerId, entry.count] as const),
    rngState,
  );
  rngState = plurality.rngState;

  let executedTarget: PlayerState | null = null;
  let updatedPlayers: PlayerState[] = [...state.players];

  if (plurality.targetId !== null) {
    const executedId = plurality.targetId;
    updatedPlayers = state.players.map((player) =>
      player.playerId === executedId ? { ...player, alive: false } : player,
    );
    executedTarget = findPlayerById(updatedPlayers, executedId);

    buffer.push(
      { kind: "public" },
      {
        kind: "player_executed",
        playerId: executedId,
      },
    );
  }

  if (executedTarget !== null && executedTarget.role !== null) {
    const speciesResult = ROLE_METADATA[executedTarget.role].speciesResult;
    for (const player of updatedPlayers) {
      if (player.alive && player.role === "medium") {
        buffer.push(
          { kind: "medium" },
          {
            kind: "medium_result",
            mediumPlayerId: player.playerId,
            executedPlayerId: executedTarget.playerId,
            result: speciesResult,
          },
        );
        nextAbilityRecords?.push({
          dayNumber: state.dayNumber,
          actorPlayerId: player.playerId,
          kind: "medium",
          targetPlayerId: executedTarget.playerId,
          result: speciesResult,
        });
      }
    }
  }

  const executedPlayerId =
    executedTarget !== null ? executedTarget.playerId : null;
  const updatedHistory = upsertDailyHistory(
    state.dailyHistory,
    state.dayNumber,
    (existing) => ({
      dayNumber: state.dayNumber,
      executedPlayerId,
      victimPlayerIds: existing !== null ? existing.victimPlayerIds : [],
    }),
  );

  const latestVoteTally: LatestVoteTally = {
    dayNumber: state.dayNumber,
    counts,
    ballots,
  };

  return finalizePhaseOrEndGame({
    state,
    nowMs,
    rngState,
    updatedPlayers,
    updatedHistory,
    nextAbilityRecords,
    latestVoteTally,
    fromPhase: "vote",
    toPhase: "night",
    nextDayNumber: state.dayNumber,
    nextPhaseDurationMs: state.config.nightDurationMs,
    buffer,
  });
}
