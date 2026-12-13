import { pickOne } from "./rng";
import { evaluateWinner, ROLE_METADATA } from "./roles";
import {
  type AbilityHistoryRecord,
  type CampId,
  type DailyHistoryEntry,
  type EventPhase,
  type GameEvent,
  type GameEventEnvelope,
  makeEventSeq,
  type PlayerId,
  type PlayerState,
  type VillageId,
  type VillageState,
  type VisibilityScope,
} from "./types";

export interface ResolutionOutput {
  readonly state: VillageState;
  readonly emittedEvents: readonly GameEventEnvelope[];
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

function findPlayerById(
  players: readonly PlayerState[],
  playerId: PlayerId,
): PlayerState | null {
  for (const player of players) {
    if (player.playerId === playerId) {
      return player;
    }
  }
  return null;
}

export function resolveNight(
  state: VillageState,
  nowMs: number,
): ResolutionOutput {
  const occurredAt = new Date(nowMs).toISOString();
  let rngState = state.rngState;
  let nextSeq = state.nextSeq;
  const emitted: GameEventEnvelope[] = [];
  const nextAbilityRecords: AbilityHistoryRecord[] | undefined =
    state.abilityRecords !== undefined ? [...state.abilityRecords] : undefined;

  const pushNightEvent = (
    visibility: VisibilityScope,
    payload: GameEvent,
    phase: EventPhase = "night",
    dayNumber: number = state.dayNumber,
  ): void => {
    const envelope = buildEventEnvelope({
      seq: nextSeq,
      villageId: state.villageId,
      occurredAt,
      phase,
      dayNumber,
      visibility,
      payload,
    });
    nextSeq += 1;
    emitted.push(envelope);
  };

  for (const player of state.players) {
    if (!player.alive || player.role !== "seer") {
      continue;
    }
    const submitted = state.nightActions[player.playerId];
    let target: PlayerState | null = null;
    if (
      submitted !== undefined &&
      submitted.actionKind === "fortune" &&
      submitted.targetPlayerId !== player.playerId
    ) {
      const candidate = findPlayerById(state.players, submitted.targetPlayerId);
      if (candidate?.alive) {
        target = candidate;
      }
    }
    if (target === null) {
      const candidates = toNonEmptyArray(
        state.players.filter((p) => p.alive && p.playerId !== player.playerId),
      );
      if (candidates !== null) {
        const [picked, nextRng] = pickOne(rngState, candidates);
        rngState = nextRng;
        target = picked;
      }
    }
    if (target !== null && target.role !== null) {
      const speciesResult = ROLE_METADATA[target.role].speciesResult;
      pushNightEvent(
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

  let attackTargetId: PlayerId | null = null;
  if (state.dayNumber === 1) {
    for (const player of state.players) {
      if (player.isDummy && player.alive) {
        attackTargetId = player.playerId;
        break;
      }
    }
  } else {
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
      let maxVotes = 0;
      for (const count of voteCounts.values()) {
        if (count > maxVotes) {
          maxVotes = count;
        }
      }
      const topTargets: PlayerId[] = [];
      for (const [targetId, count] of voteCounts.entries()) {
        if (count === maxVotes) {
          topTargets.push(targetId);
        }
      }
      const nonEmptyTop = toNonEmptyArray(topTargets);
      if (nonEmptyTop !== null) {
        const [picked, nextRng] = pickOne(rngState, nonEmptyTop);
        rngState = nextRng;
        attackTargetId = picked;
        selectedByPlayerId = firstVoter.get(picked) ?? null;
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
      pushNightEvent(
        { kind: "wolves" },
        {
          kind: "wolf_attack_selected",
          selectedByPlayerId,
          targetPlayerId: attackTargetId,
        },
      );
    }
  }

  const protectedIds = new Set<PlayerId>();
  if (state.dayNumber >= 2) {
    for (const player of state.players) {
      if (!player.alive || player.role !== "bodyguard") {
        continue;
      }
      const submitted = state.nightActions[player.playerId];
      let guardTargetId: PlayerId | null = null;
      if (
        submitted !== undefined &&
        submitted.actionKind === "guard" &&
        submitted.targetPlayerId !== player.playerId
      ) {
        const candidate = findPlayerById(
          state.players,
          submitted.targetPlayerId,
        );
        if (candidate?.alive) {
          guardTargetId = candidate.playerId;
        }
      }
      if (guardTargetId === null) {
        const candidates = toNonEmptyArray(
          state.players.filter(
            (p) => p.alive && p.playerId !== player.playerId,
          ),
        );
        if (candidates !== null) {
          const [picked, nextRng] = pickOne(rngState, candidates);
          rngState = nextRng;
          guardTargetId = picked.playerId;
        }
      }
      if (guardTargetId !== null) {
        protectedIds.add(guardTargetId);
      }
    }
  }

  const victimPlayerIds: PlayerId[] =
    attackTargetId !== null && !protectedIds.has(attackTargetId)
      ? [attackTargetId]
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

  pushNightEvent(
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

  const dayHistoryEntry = updatedHistory.find(
    (entry) => entry.dayNumber === state.dayNumber,
  );
  const matchingTally =
    state.latestVoteTally !== undefined &&
    state.latestVoteTally.dayNumber === state.dayNumber
      ? state.latestVoteTally
      : null;
  const voteTalliedEvent =
    matchingTally === null
      ? [...state.events]
          .reverse()
          .find(
            (event) =>
              event.dayNumber === state.dayNumber &&
              event.payload.kind === "vote_tallied",
          )
      : undefined;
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

  pushNightEvent(
    { kind: "public" },
    {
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
    },
  );

  const winner = evaluateWinner(updatedPlayers);
  if (winner !== null) {
    pushNightEvent(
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
      nextSeq,
      players: updatedPlayers,
      votes: {},
      nightActions: {},
      dailyHistory: updatedHistory,
      events: [...state.events, ...emitted],
      ...(nextAbilityRecords !== undefined
        ? { abilityRecords: nextAbilityRecords }
        : {}),
      latestVoteTally: undefined,
    };
    return { state: nextState, emittedEvents: emitted };
  }

  const nextDayNumber = state.dayNumber + 1;
  const nextPhaseEndsAtMs = nowMs + state.config.dayDurationMs;
  pushNightEvent(
    { kind: "public" },
    {
      kind: "phase_changed",
      fromPhase: "night",
      toPhase: "day",
      dayNumber: nextDayNumber,
      phaseEndsAt: new Date(nextPhaseEndsAtMs).toISOString(),
    },
    "day",
    nextDayNumber,
  );

  const nextState: VillageState = {
    ...state,
    phase: "day",
    dayNumber: nextDayNumber,
    phaseEndsAtMs: nextPhaseEndsAtMs,
    rngState,
    nextSeq,
    players: updatedPlayers,
    votes: {},
    nightActions: {},
    dailyHistory: updatedHistory,
    events: [...state.events, ...emitted],
    ...(nextAbilityRecords !== undefined
      ? { abilityRecords: nextAbilityRecords }
      : {}),
    latestVoteTally: undefined,
  };

  return { state: nextState, emittedEvents: emitted };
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
  const occurredAt = new Date(nowMs).toISOString();
  let rngState = state.rngState;
  let nextSeq = state.nextSeq;
  const emitted: GameEventEnvelope[] = [];
  const nextAbilityRecords: AbilityHistoryRecord[] | undefined =
    state.abilityRecords !== undefined ? [...state.abilityRecords] : undefined;

  const pushVoteEvent = (
    visibility: VisibilityScope,
    payload: GameEvent,
    phase: EventPhase = "vote",
    dayNumber: number = state.dayNumber,
  ): void => {
    const envelope = buildEventEnvelope({
      seq: nextSeq,
      villageId: state.villageId,
      occurredAt,
      phase,
      dayNumber,
      visibility,
      payload,
    });
    nextSeq += 1;
    emitted.push(envelope);
  };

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

  pushVoteEvent(
    { kind: "public" },
    {
      kind: "vote_tallied",
      counts,
      ballots,
    },
  );

  let maxVotes = 0;
  for (const entry of counts) {
    if (entry.count > maxVotes) {
      maxVotes = entry.count;
    }
  }

  const topCandidates = toNonEmptyArray(
    counts
      .filter((entry) => entry.count === maxVotes)
      .map((entry) => entry.targetPlayerId),
  );

  let executedTarget: PlayerState | null = null;
  let updatedPlayers: PlayerState[] = [...state.players];

  if (topCandidates !== null) {
    const [executedId, nextRng] = pickOne(rngState, topCandidates);
    rngState = nextRng;
    updatedPlayers = state.players.map((player) =>
      player.playerId === executedId ? { ...player, alive: false } : player,
    );
    executedTarget = findPlayerById(updatedPlayers, executedId);

    pushVoteEvent(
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
        pushVoteEvent(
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

  const latestVoteTally = {
    dayNumber: state.dayNumber,
    counts,
    ballots,
  };

  const winner = evaluateWinner(updatedPlayers);
  if (winner !== null) {
    pushVoteEvent(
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
      nextSeq,
      players: updatedPlayers,
      votes: {},
      nightActions: {},
      dailyHistory: updatedHistory,
      events: [...state.events, ...emitted],
      ...(nextAbilityRecords !== undefined
        ? { abilityRecords: nextAbilityRecords }
        : {}),
      latestVoteTally,
    };
    return { state: nextState, emittedEvents: emitted };
  }

  const nextPhaseEndsAtMs = nowMs + state.config.nightDurationMs;
  pushVoteEvent(
    { kind: "public" },
    {
      kind: "phase_changed",
      fromPhase: "vote",
      toPhase: "night",
      dayNumber: state.dayNumber,
      phaseEndsAt: new Date(nextPhaseEndsAtMs).toISOString(),
    },
    "night",
    state.dayNumber,
  );

  const nextState: VillageState = {
    ...state,
    phase: "night",
    phaseEndsAtMs: nextPhaseEndsAtMs,
    rngState,
    nextSeq,
    players: updatedPlayers,
    votes: {},
    nightActions: {},
    dailyHistory: updatedHistory,
    events: [...state.events, ...emitted],
    ...(nextAbilityRecords !== undefined
      ? { abilityRecords: nextAbilityRecords }
      : {}),
    latestVoteTally,
  };

  return { state: nextState, emittedEvents: emitted };
}
