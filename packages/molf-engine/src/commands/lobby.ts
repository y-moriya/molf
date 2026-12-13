import {
  assertRecruiting,
  errorResult,
  findPlayerByUserId,
  isNonNegativeSafeInt,
  isPositiveSafeInt,
} from "../helpers";
import { buildEventEnvelope } from "../resolution";
import { initRng } from "../rng";
import { assignRoles, getTotalSeats, validateRoleComposition } from "../roles";
import {
  DEFAULT_VILLAGE_CONFIG_VALUES,
  type EngineResult,
  type GameEventEnvelope,
  makePlayerId,
  type PlayerState,
  type RoleId,
  type UserId,
  type VillageCommand,
  type VillageConfig,
  type VillageId,
  type VillageState,
} from "../types";

export interface CreateVillageInput {
  readonly villageId: VillageId;
  readonly creatorUserId: UserId;
  readonly name: string;
  readonly roleComposition: Readonly<Record<RoleId, number>>;
  readonly rngSeed: number;
  readonly openVote?: boolean | undefined;
  readonly dummyDisplayName?: string | undefined;
  readonly dayDurationMs?: number | undefined;
  readonly voteDurationMs?: number | undefined;
  readonly nightDurationMs?: number | undefined;
  readonly speechCooldownMs?: number | undefined;
  readonly maxSpeechLength?: number | undefined;
  readonly maxDailySpeeches?: number | undefined;
}

export function createVillage(
  input: CreateVillageInput,
  nowMs: number,
): EngineResult {
  if (!Number.isFinite(nowMs)) {
    return errorResult({
      code: "VALIDATION_ERROR",
      message: "nowMs must be a finite number",
      retryable: false,
    });
  }
  if (!Number.isFinite(input.rngSeed)) {
    return errorResult({
      code: "VALIDATION_ERROR",
      message: "rngSeed must be a finite number",
      retryable: false,
    });
  }

  const trimmedName = input.name.trim();
  if (trimmedName.length === 0 || trimmedName.length > 100) {
    return errorResult({
      code: "VALIDATION_ERROR",
      message: "Village name must be between 1 and 100 characters",
      retryable: false,
    });
  }

  const compositionError = validateRoleComposition(input.roleComposition);
  if (compositionError !== null) {
    return errorResult(compositionError);
  }

  const dummyDisplayName = (
    input.dummyDisplayName ?? DEFAULT_VILLAGE_CONFIG_VALUES.dummyDisplayName
  ).trim();
  if (dummyDisplayName.length === 0 || dummyDisplayName.length > 64) {
    return errorResult({
      code: "VALIDATION_ERROR",
      message: "dummyDisplayName must be between 1 and 64 characters",
      retryable: false,
    });
  }

  const config: VillageConfig = {
    name: trimmedName,
    roleComposition: { ...input.roleComposition },
    openVote: input.openVote ?? DEFAULT_VILLAGE_CONFIG_VALUES.openVote,
    dummyDisplayName,
    dayDurationMs:
      input.dayDurationMs ?? DEFAULT_VILLAGE_CONFIG_VALUES.dayDurationMs,
    voteDurationMs:
      input.voteDurationMs ?? DEFAULT_VILLAGE_CONFIG_VALUES.voteDurationMs,
    nightDurationMs:
      input.nightDurationMs ?? DEFAULT_VILLAGE_CONFIG_VALUES.nightDurationMs,
    speechCooldownMs:
      input.speechCooldownMs ?? DEFAULT_VILLAGE_CONFIG_VALUES.speechCooldownMs,
    maxSpeechLength:
      input.maxSpeechLength ?? DEFAULT_VILLAGE_CONFIG_VALUES.maxSpeechLength,
    maxDailySpeeches:
      input.maxDailySpeeches ?? DEFAULT_VILLAGE_CONFIG_VALUES.maxDailySpeeches,
  };

  if (
    !isPositiveSafeInt(config.dayDurationMs) ||
    !isPositiveSafeInt(config.voteDurationMs) ||
    !isPositiveSafeInt(config.nightDurationMs) ||
    !isNonNegativeSafeInt(config.speechCooldownMs) ||
    !isPositiveSafeInt(config.maxSpeechLength) ||
    !isPositiveSafeInt(config.maxDailySpeeches)
  ) {
    return errorResult({
      code: "VALIDATION_ERROR",
      message: "Village timing and speech limits must be valid integers",
      retryable: false,
    });
  }

  const dummyPlayer: PlayerState = {
    playerId: makePlayerId(0),
    userId: null,
    personaId: null,
    displayName: config.dummyDisplayName,
    participantKind: "npc",
    isDummy: true,
    alive: true,
    role: null,
    hopeRole: null,
    dailySpeechCount: 0,
    lastSpeechAtMs: null,
  };

  const maxPlayers = getTotalSeats(config.roleComposition);
  const createdEvent = buildEventEnvelope({
    seq: 1,
    villageId: input.villageId,
    occurredAt: new Date(nowMs).toISOString(),
    phase: "recruiting",
    dayNumber: 0,
    visibility: { kind: "public" },
    payload: {
      kind: "village_created",
      name: config.name,
      creatorUserId: input.creatorUserId,
      maxPlayers,
      roleComposition: config.roleComposition,
    },
  });

  const finalState: VillageState = {
    villageId: input.villageId,
    creatorUserId: input.creatorUserId,
    config,
    status: "recruiting",
    phase: "recruiting",
    dayNumber: 0,
    phaseEndsAtMs: null,
    rngState: initRng(input.rngSeed),
    nextSeq: 2,
    nextPlayerIndex: 1,
    players: [dummyPlayer],
    votes: {},
    nightActions: {},
    dailyHistory: [],
    events: [createdEvent],
    processedActions: {},
    abilityRecords: [],
  };

  return {
    ok: true,
    state: finalState,
    emittedEvents: [createdEvent],
    deduplicated: false,
  };
}

export function handleJoinVillage(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "join_village" }>,
  nowMs: number,
): EngineResult {
  const recruitingError = assertRecruiting(
    state,
    "Village has already started",
    "Village is no longer recruiting",
  );
  if (recruitingError !== null) {
    return recruitingError;
  }

  const existing = findPlayerByUserId(state.players, command.actor.userId);
  if (existing !== null) {
    return errorResult({
      code: "CONFLICT_ACTION",
      message: "User has already joined this village",
      retryable: false,
    });
  }

  const trimmedDisplayName = command.displayName.trim();
  if (trimmedDisplayName.length === 0 || trimmedDisplayName.length > 64) {
    return errorResult({
      code: "VALIDATION_ERROR",
      message: "displayName must be between 1 and 64 characters",
      retryable: false,
    });
  }

  const maxPlayers = getTotalSeats(state.config.roleComposition);
  if (state.players.length >= maxPlayers) {
    return errorResult({
      code: "VILLAGE_FULL",
      message: "Village is full",
      retryable: false,
    });
  }

  const playerId = makePlayerId(state.nextPlayerIndex);
  const newPlayer: PlayerState = {
    playerId,
    userId: command.actor.userId,
    personaId: command.personaId ?? null,
    displayName: trimmedDisplayName,
    participantKind: command.participantKind,
    isDummy: false,
    alive: true,
    role: null,
    hopeRole: command.hopeRole ?? null,
    dailySpeechCount: 0,
    lastSpeechAtMs: null,
  };

  const joinedEvent = buildEventEnvelope({
    seq: state.nextSeq,
    villageId: state.villageId,
    occurredAt: new Date(nowMs).toISOString(),
    phase: "recruiting",
    dayNumber: 0,
    visibility: { kind: "public" },
    payload: {
      kind: "player_joined",
      playerId,
      userId: command.actor.userId,
      displayName: trimmedDisplayName,
      participantKind: command.participantKind,
    },
  });

  const nextState: VillageState = {
    ...state,
    nextSeq: state.nextSeq + 1,
    nextPlayerIndex: state.nextPlayerIndex + 1,
    players: [...state.players, newPlayer],
    events: [...state.events, joinedEvent],
  };

  return {
    ok: true,
    state: nextState,
    emittedEvents: [joinedEvent],
    deduplicated: false,
  };
}

export function handleLeaveVillage(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "leave_village" }>,
  nowMs: number,
): EngineResult {
  const recruitingError = assertRecruiting(
    state,
    "Cannot leave village after game has started",
  );
  if (recruitingError !== null) {
    return recruitingError;
  }

  const targetPlayer = findPlayerByUserId(state.players, command.actor.userId);
  if (targetPlayer === null) {
    return errorResult({
      code: "NOT_FOUND",
      message: "Player is not in this village",
      retryable: false,
    });
  }

  const leftEvent = buildEventEnvelope({
    seq: state.nextSeq,
    villageId: state.villageId,
    occurredAt: new Date(nowMs).toISOString(),
    phase: "recruiting",
    dayNumber: 0,
    visibility: { kind: "public" },
    payload: {
      kind: "player_left",
      playerId: targetPlayer.playerId,
      reason: "voluntary",
    },
  });

  const nextState: VillageState = {
    ...state,
    nextSeq: state.nextSeq + 1,
    players: state.players.filter((p) => p.playerId !== targetPlayer.playerId),
    events: [...state.events, leftEvent],
  };

  return {
    ok: true,
    state: nextState,
    emittedEvents: [leftEvent],
    deduplicated: false,
  };
}

export function handleUpdateVillageSettings(
  state: VillageState,
  command: Extract<
    VillageCommand,
    { readonly kind: "update_village_settings" }
  >,
  nowMs: number,
): EngineResult {
  const recruitingError = assertRecruiting(
    state,
    "Village settings cannot be changed after the game has started",
  );
  if (recruitingError !== null) {
    return recruitingError;
  }

  if (command.actor.userId !== state.creatorUserId) {
    return errorResult({
      code: "FORBIDDEN_ROLE",
      message: "Only the village creator can change village settings",
      retryable: false,
    });
  }

  const dayDurationMs = command.dayDurationMs ?? state.config.dayDurationMs;
  const voteDurationMs = command.voteDurationMs ?? state.config.voteDurationMs;
  const nightDurationMs =
    command.nightDurationMs ?? state.config.nightDurationMs;
  if (
    !isPositiveSafeInt(dayDurationMs) ||
    !isPositiveSafeInt(voteDurationMs) ||
    !isPositiveSafeInt(nightDurationMs)
  ) {
    return errorResult({
      code: "VALIDATION_ERROR",
      message: "Village durations must be positive integers",
      retryable: false,
    });
  }

  const openVote = command.openVote ?? state.config.openVote;
  const roleComposition =
    command.roleComposition !== undefined
      ? { ...command.roleComposition }
      : state.config.roleComposition;

  if (command.roleComposition !== undefined) {
    const compositionError = validateRoleComposition(roleComposition);
    if (compositionError !== null) {
      return errorResult(compositionError);
    }
    const totalSeats = getTotalSeats(roleComposition);
    if (totalSeats < state.players.length) {
      return errorResult({
        code: "VALIDATION_ERROR",
        message: `Role composition total (${totalSeats}) cannot be less than current participants (${state.players.length})`,
        retryable: false,
      });
    }
  }

  const updatedEvent = buildEventEnvelope({
    seq: state.nextSeq,
    villageId: state.villageId,
    occurredAt: new Date(nowMs).toISOString(),
    phase: "recruiting",
    dayNumber: 0,
    visibility: { kind: "public" },
    payload: {
      kind: "village_settings_updated",
      dayDurationMs,
      voteDurationMs,
      nightDurationMs,
      openVote,
      roleComposition,
    },
  });

  const nextState: VillageState = {
    ...state,
    config: {
      ...state.config,
      dayDurationMs,
      voteDurationMs,
      nightDurationMs,
      openVote,
      roleComposition,
    },
    nextSeq: state.nextSeq + 1,
    events: [...state.events, updatedEvent],
  };

  return {
    ok: true,
    state: nextState,
    emittedEvents: [updatedEvent],
    deduplicated: false,
  };
}

export function handleStartGame(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "start_game" }>,
  nowMs: number,
): EngineResult {
  const recruitingError = assertRecruiting(state, "Game has already started");
  if (recruitingError !== null) {
    return recruitingError;
  }

  if (
    command.actor.userId !== state.creatorUserId &&
    command.startedByAdmin !== true
  ) {
    return errorResult({
      code: "FORBIDDEN_ROLE",
      message: "Only the village creator can start the game",
      retryable: false,
    });
  }

  const maxPlayers = getTotalSeats(state.config.roleComposition);
  if (state.players.length !== maxPlayers) {
    return errorResult({
      code: "VALIDATION_ERROR",
      message: `Cannot start game until village is full (${state.players.length}/${maxPlayers})`,
      retryable: false,
    });
  }

  const { assignments, rngState } = assignRoles(
    state.players,
    state.config.roleComposition,
    state.rngState,
  );

  const assignedPlayers: PlayerState[] = state.players.map((player) => {
    const role = assignments.get(player.playerId) ?? null;
    return {
      ...player,
      role,
    };
  });

  const occurredAt = new Date(nowMs).toISOString();
  const phaseEndsAtMs = nowMs + state.config.nightDurationMs;
  const phaseEndsAt = new Date(phaseEndsAtMs).toISOString();
  let nextSeq = state.nextSeq;
  const emitted: GameEventEnvelope[] = [];

  for (const player of assignedPlayers) {
    if (player.role === null) {
      continue;
    }
    emitted.push(
      buildEventEnvelope({
        seq: nextSeq,
        villageId: state.villageId,
        occurredAt,
        phase: "night",
        dayNumber: 1,
        visibility: { kind: "player", playerId: player.playerId },
        payload: {
          kind: "role_assigned",
          playerId: player.playerId,
          role: player.role,
        },
      }),
    );
    nextSeq += 1;
  }

  const wolfPlayerIds = assignedPlayers
    .filter((p) => p.role === "werewolf")
    .map((p) => p.playerId);

  emitted.push(
    buildEventEnvelope({
      seq: nextSeq,
      villageId: state.villageId,
      occurredAt,
      phase: "night",
      dayNumber: 1,
      visibility: { kind: "wolves" },
      payload: {
        kind: "wolf_roster_revealed",
        wolfPlayerIds,
      },
    }),
  );
  nextSeq += 1;

  emitted.push(
    buildEventEnvelope({
      seq: nextSeq,
      villageId: state.villageId,
      occurredAt,
      phase: "night",
      dayNumber: 1,
      visibility: { kind: "public" },
      payload: {
        kind: "game_started",
        participants: assignedPlayers.map((p) => ({
          playerId: p.playerId,
          displayName: p.displayName,
        })),
        initialPhase: "night",
        phaseEndsAt,
      },
    }),
  );
  nextSeq += 1;

  const nextState: VillageState = {
    ...state,
    status: "playing",
    phase: "night",
    dayNumber: 1,
    phaseEndsAtMs,
    rngState,
    nextSeq,
    players: assignedPlayers,
    votes: {},
    nightActions: {},
    events: [...state.events, ...emitted],
  };

  return {
    ok: true,
    state: nextState,
    emittedEvents: emitted,
    deduplicated: false,
  };
}
