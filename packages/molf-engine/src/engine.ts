import {
  buildEventEnvelope,
  resolveDay,
  resolveNight,
  resolveVote,
} from "./resolution";
import { initRng } from "./rng";
import {
  assignRoles,
  getTotalSeats,
  ROLE_METADATA,
  validateRoleComposition,
} from "./roles";
import {
  type AbilityHistoryRecord,
  type ApiError,
  type ApplyCommandOptions,
  DEFAULT_VILLAGE_CONFIG_VALUES,
  type EngineResult,
  type GameEvent,
  type GameEventEnvelope,
  makePlayerId,
  type PlayerId,
  type PlayerState,
  type RoleId,
  type SpeechChannel,
  type UserId,
  type VillageCommand,
  type VillageConfig,
  type VillageId,
  type VillageState,
  type VisibilityScope,
} from "./types";
import { canReferenceEnvelope, canReferenceSeq } from "./visibility";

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

function errorResult(error: ApiError): EngineResult {
  return { ok: false, error };
}

function isPositiveSafeInt(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeSafeInt(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function findPlayerByUserId(
  players: readonly PlayerState[],
  userId: UserId,
): PlayerState | null {
  for (const player of players) {
    if (player.userId === userId) {
      return player;
    }
  }
  return null;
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

export function getActionCacheKey(command: VillageCommand): string | null {
  if (command.clientActionId === undefined) {
    return null;
  }
  switch (command.kind) {
    case "join_village":
    case "leave_village":
    case "start_game":
    case "update_village_settings":
    case "post_speech":
    case "cast_vote":
    case "submit_night_action":
      return `${command.actor.userId}:${command.clientActionId}`;
    case "abandon_village": {
      const actorKey =
        command.actor === "system" ? "__system__" : command.actor.userId;
      return `${actorKey}:${command.clientActionId}`;
    }
    case "advance_phase":
    case "close_epilogue":
      return `__system__:${command.clientActionId}`;
    default: {
      const _exhaustive: never = command;
      return _exhaustive;
    }
  }
}

function computeCommandFingerprint(command: VillageCommand): string {
  switch (command.kind) {
    case "join_village":
      return JSON.stringify({
        kind: command.kind,
        displayName: command.displayName.trim(),
        participantKind: command.participantKind,
        personaId: command.personaId ?? null,
        hopeRole: command.hopeRole ?? null,
      });
    case "leave_village":
    case "start_game":
    case "close_epilogue":
      return JSON.stringify({ kind: command.kind });
    case "post_speech":
      return JSON.stringify({
        kind: command.kind,
        channel: command.channel,
        content: command.content,
        replyToSeq: command.replyToSeq ?? null,
      });
    case "cast_vote":
      return JSON.stringify({
        kind: command.kind,
        targetPlayerId: command.targetPlayerId,
      });
    case "submit_night_action":
      return JSON.stringify({
        kind: command.kind,
        actionKind: command.actionKind,
        targetPlayerId: command.targetPlayerId,
      });
    case "advance_phase":
      return JSON.stringify({
        kind: command.kind,
        expectedPhase: command.expectedPhase ?? null,
        expectedDayNumber: command.expectedDayNumber ?? null,
      });
    case "abandon_village":
      return JSON.stringify({
        kind: command.kind,
        reason: command.reason,
      });
    case "update_village_settings":
      return JSON.stringify({
        kind: command.kind,
        dayDurationMs: command.dayDurationMs ?? null,
        voteDurationMs: command.voteDurationMs ?? null,
        nightDurationMs: command.nightDurationMs ?? null,
        openVote: command.openVote ?? null,
        roleComposition: command.roleComposition ?? null,
      });
    default: {
      const _exhaustive: never = command;
      return _exhaustive;
    }
  }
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

function handleJoinVillage(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "join_village" }>,
  nowMs: number,
): EngineResult {
  if (state.status !== "recruiting") {
    if (state.status === "playing") {
      return errorResult({
        code: "ALREADY_STARTED",
        message: "Village has already started",
        retryable: false,
      });
    }
    return errorResult({
      code: "VILLAGE_ENDED",
      message: "Village is no longer recruiting",
      retryable: false,
    });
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

function handleLeaveVillage(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "leave_village" }>,
  nowMs: number,
): EngineResult {
  if (state.status !== "recruiting") {
    if (state.status === "playing") {
      return errorResult({
        code: "ALREADY_STARTED",
        message: "Cannot leave village after game has started",
        retryable: false,
      });
    }
    return errorResult({
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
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

function handleUpdateVillageSettings(
  state: VillageState,
  command: Extract<
    VillageCommand,
    { readonly kind: "update_village_settings" }
  >,
  nowMs: number,
): EngineResult {
  if (state.status !== "recruiting") {
    if (state.status === "playing") {
      return errorResult({
        code: "ALREADY_STARTED",
        message:
          "Village settings cannot be changed after the game has started",
        retryable: false,
      });
    }
    return errorResult({
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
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

function handleStartGame(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "start_game" }>,
  nowMs: number,
): EngineResult {
  if (state.status !== "recruiting") {
    if (state.status === "playing") {
      return errorResult({
        code: "ALREADY_STARTED",
        message: "Game has already started",
        retryable: false,
      });
    }
    return errorResult({
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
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

function buildSpeechPayloadAndScope(
  channel: SpeechChannel,
  speakerId: PlayerId,
  content: string,
  replyToSeq: Extract<
    VillageCommand,
    { readonly kind: "post_speech" }
  >["replyToSeq"],
): { readonly payload: GameEvent; readonly visibility: VisibilityScope } {
  switch (channel) {
    case "public":
      return {
        visibility: { kind: "public" },
        payload:
          replyToSeq !== undefined
            ? { kind: "speech_public", speakerId, content, replyToSeq }
            : { kind: "speech_public", speakerId, content },
      };
    case "wolf":
      return {
        visibility: { kind: "wolves" },
        payload:
          replyToSeq !== undefined
            ? { kind: "speech_wolf", speakerId, content, replyToSeq }
            : { kind: "speech_wolf", speakerId, content },
      };
    case "monologue":
      return {
        visibility: { kind: "player", playerId: speakerId },
        payload:
          replyToSeq !== undefined
            ? { kind: "speech_monologue", speakerId, content, replyToSeq }
            : { kind: "speech_monologue", speakerId, content },
      };
    case "grave":
      return {
        visibility: { kind: "dead" },
        payload:
          replyToSeq !== undefined
            ? { kind: "speech_grave", speakerId, content, replyToSeq }
            : { kind: "speech_grave", speakerId, content },
      };
    default: {
      const _exhaustive: never = channel;
      return _exhaustive;
    }
  }
}

function handlePostSpeech(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "post_speech" }>,
  nowMs: number,
  options?: ApplyCommandOptions,
): EngineResult {
  if (state.status === "archived" || state.status === "abandoned") {
    return errorResult({
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
  }
  // 募集中は参加者の公開チャットだけ許可する（他チャンネルは下の
  // チャンネル別検証で playing 条件により拒否される）。

  const player = findPlayerByUserId(state.players, command.actor.userId);
  if (player === null) {
    return errorResult({
      code: "FORBIDDEN_ROLE",
      message: "Spectators cannot post speeches",
      retryable: false,
    });
  }

  if (
    command.content.trim().length === 0 ||
    command.content.length > state.config.maxSpeechLength
  ) {
    return errorResult({
      code: "VALIDATION_ERROR",
      message: `Speech content must be 1 to ${state.config.maxSpeechLength} characters`,
      retryable: false,
    });
  }

  let trackPublicQuota = false;

  switch (command.channel) {
    case "public": {
      if (state.status === "playing") {
        if (state.phase !== "day") {
          return errorResult({
            code: "FORBIDDEN_PHASE",
            message: "Public speech is only allowed during day or epilogue",
            retryable: false,
          });
        }
        if (!player.alive) {
          return errorResult({
            code: "FORBIDDEN_ROLE",
            message: "Dead players cannot post public speeches",
            retryable: false,
          });
        }
        if (player.dailySpeechCount >= state.config.maxDailySpeeches) {
          return errorResult({
            code: "RATE_LIMITED",
            message: "Daily speech limit reached",
            retryable: true,
          });
        }
        if (
          player.lastSpeechAtMs !== null &&
          nowMs - player.lastSpeechAtMs < state.config.speechCooldownMs
        ) {
          return errorResult({
            code: "RATE_LIMITED",
            message: "Speech cooldown active",
            retryable: true,
          });
        }
        trackPublicQuota = true;
      }
      break;
    }
    case "wolf": {
      if (state.status !== "playing" || state.phase !== "night") {
        return errorResult({
          code: "FORBIDDEN_PHASE",
          message: "Wolf chat is only allowed during night phase",
          retryable: false,
        });
      }
      if (!player.alive || player.role !== "werewolf") {
        return errorResult({
          code: "FORBIDDEN_ROLE",
          message: "Only alive werewolves can post in wolf chat",
          retryable: false,
        });
      }
      break;
    }
    case "monologue": {
      if (state.status !== "playing") {
        return errorResult({
          code: "FORBIDDEN_PHASE",
          message: "Monologue is only allowed while game is playing",
          retryable: false,
        });
      }
      break;
    }
    case "grave": {
      if (state.status !== "playing") {
        return errorResult({
          code: "FORBIDDEN_PHASE",
          message: "Grave chat is only allowed while game is playing",
          retryable: false,
        });
      }
      if (player.alive) {
        return errorResult({
          code: "FORBIDDEN_ROLE",
          message: "Alive players cannot post in grave chat",
          retryable: false,
        });
      }
      break;
    }
    default: {
      const _exhaustive: never = command.channel;
      return _exhaustive;
    }
  }

  if (command.replyToSeq !== undefined) {
    const viewer = { kind: "user", userId: command.actor.userId } as const;
    const allowed =
      options?.replyTargetEnvelope !== undefined
        ? options.replyTargetEnvelope !== null &&
          canReferenceEnvelope(
            options.replyTargetEnvelope,
            command.channel,
            viewer,
            state,
          )
        : canReferenceSeq(command.replyToSeq, command.channel, viewer, state);
    if (!allowed) {
      return errorResult({
        code: "INVALID_TARGET",
        message: "Referenced event cannot be replied to",
        retryable: false,
      });
    }
  }

  const { payload, visibility } = buildSpeechPayloadAndScope(
    command.channel,
    player.playerId,
    command.content,
    command.replyToSeq,
  );

  const speechEvent = buildEventEnvelope({
    seq: state.nextSeq,
    villageId: state.villageId,
    occurredAt: new Date(nowMs).toISOString(),
    phase: state.phase,
    dayNumber: state.dayNumber,
    visibility,
    payload,
  });

  const updatedPlayers = trackPublicQuota
    ? state.players.map((p) =>
        p.playerId === player.playerId
          ? {
              ...p,
              dailySpeechCount: p.dailySpeechCount + 1,
              lastSpeechAtMs: nowMs,
            }
          : p,
      )
    : state.players;

  const nextState: VillageState = {
    ...state,
    nextSeq: state.nextSeq + 1,
    players: updatedPlayers,
    events: [...state.events, speechEvent],
  };

  return {
    ok: true,
    state: nextState,
    emittedEvents: [speechEvent],
    deduplicated: false,
  };
}

function handleCastVote(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "cast_vote" }>,
  nowMs: number,
): EngineResult {
  if (
    state.status === "epilogue" ||
    state.status === "archived" ||
    state.status === "abandoned"
  ) {
    return errorResult({
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
  }
  if (state.status !== "playing" || state.phase !== "vote") {
    return errorResult({
      code: "FORBIDDEN_PHASE",
      message: "Voting is only allowed during vote phase",
      retryable: false,
    });
  }

  const voter = findPlayerByUserId(state.players, command.actor.userId);
  if (voter === null || !voter.alive) {
    return errorResult({
      code: "FORBIDDEN_ROLE",
      message: "Only alive participants can vote",
      retryable: false,
    });
  }

  const target = findPlayerById(state.players, command.targetPlayerId);
  if (target === null || !target.alive || target.playerId === voter.playerId) {
    return errorResult({
      code: "INVALID_TARGET",
      message: "Vote target must be another alive player",
      retryable: false,
    });
  }

  const voteEvent = buildEventEnvelope({
    seq: state.nextSeq,
    villageId: state.villageId,
    occurredAt: new Date(nowMs).toISOString(),
    phase: "vote",
    dayNumber: state.dayNumber,
    visibility: { kind: "player", playerId: voter.playerId },
    payload: {
      kind: "vote_submitted",
      voterPlayerId: voter.playerId,
      targetPlayerId: target.playerId,
    },
  });

  const nextState: VillageState = {
    ...state,
    nextSeq: state.nextSeq + 1,
    votes: {
      ...state.votes,
      [voter.playerId]: target.playerId,
    },
    events: [...state.events, voteEvent],
  };

  return {
    ok: true,
    state: nextState,
    emittedEvents: [voteEvent],
    deduplicated: false,
  };
}

function handleSubmitNightAction(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "submit_night_action" }>,
  nowMs: number,
): EngineResult {
  if (
    state.status === "epilogue" ||
    state.status === "archived" ||
    state.status === "abandoned"
  ) {
    return errorResult({
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
  }
  if (state.status !== "playing" || state.phase !== "night") {
    return errorResult({
      code: "FORBIDDEN_PHASE",
      message: "Night actions are only allowed during night phase",
      retryable: false,
    });
  }

  const actor = findPlayerByUserId(state.players, command.actor.userId);
  if (actor === null || !actor.alive || actor.role === null) {
    return errorResult({
      code: "FORBIDDEN_ROLE",
      message: "Only alive participants with a role can submit night actions",
      retryable: false,
    });
  }

  const expectedActionKind = ROLE_METADATA[actor.role].nightActionKind;
  if (expectedActionKind !== command.actionKind) {
    return errorResult({
      code: "FORBIDDEN_ROLE",
      message: `Role ${actor.role} cannot perform night action ${command.actionKind}`,
      retryable: false,
    });
  }

  if (state.dayNumber === 1 && command.actionKind === "guard") {
    return errorResult({
      code: "INVALID_TARGET",
      message: "Guard is not allowed on Day 1 night",
      retryable: false,
    });
  }

  if (state.dayNumber === 1 && command.actionKind === "attack") {
    return errorResult({
      code: "INVALID_TARGET",
      message:
        "Day 1 night forces dummy attack and does not accept attack target",
      retryable: false,
    });
  }

  const target = findPlayerById(state.players, command.targetPlayerId);
  if (target === null || !target.alive || target.playerId === actor.playerId) {
    return errorResult({
      code: "INVALID_TARGET",
      message: "Night action target must be another alive player",
      retryable: false,
    });
  }

  if (command.actionKind === "attack" && target.role === "werewolf") {
    return errorResult({
      code: "INVALID_TARGET",
      message: "Werewolves cannot attack fellow werewolves",
      retryable: false,
    });
  }

  const occurredAt = new Date(nowMs).toISOString();
  let nextSeq = state.nextSeq;
  const emitted: GameEventEnvelope[] = [];

  emitted.push(
    buildEventEnvelope({
      seq: nextSeq,
      villageId: state.villageId,
      occurredAt,
      phase: "night",
      dayNumber: state.dayNumber,
      visibility: { kind: "player", playerId: actor.playerId },
      payload: {
        kind: "night_action_submitted",
        actorPlayerId: actor.playerId,
        actionKind: command.actionKind,
        targetPlayerId: target.playerId,
      },
    }),
  );
  nextSeq += 1;

  let nextAbilityRecords: readonly AbilityHistoryRecord[] | undefined =
    state.abilityRecords;
  if (command.actionKind === "guard") {
    emitted.push(
      buildEventEnvelope({
        seq: nextSeq,
        villageId: state.villageId,
        occurredAt,
        phase: "night",
        dayNumber: state.dayNumber,
        visibility: { kind: "player", playerId: actor.playerId },
        payload: {
          kind: "guard_submitted",
          bodyguardPlayerId: actor.playerId,
          targetPlayerId: target.playerId,
        },
      }),
    );
    nextSeq += 1;
    if (state.abilityRecords !== undefined) {
      nextAbilityRecords = [
        ...state.abilityRecords,
        {
          dayNumber: state.dayNumber,
          actorPlayerId: actor.playerId,
          kind: "guard",
          targetPlayerId: target.playerId,
        },
      ];
    }
  }

  const nextState: VillageState = {
    ...state,
    nextSeq,
    nightActions: {
      ...state.nightActions,
      [actor.playerId]: {
        actionKind: command.actionKind,
        targetPlayerId: target.playerId,
      },
    },
    events: [...state.events, ...emitted],
    ...(nextAbilityRecords !== undefined
      ? { abilityRecords: nextAbilityRecords }
      : {}),
  };

  return {
    ok: true,
    state: nextState,
    emittedEvents: emitted,
    deduplicated: false,
  };
}

function handleAdvancePhase(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "advance_phase" }>,
  nowMs: number,
): EngineResult {
  if (state.status !== "playing") {
    if (state.status === "recruiting") {
      return errorResult({
        code: "FORBIDDEN_PHASE",
        message: "Cannot advance phase while recruiting",
        retryable: false,
      });
    }
    return errorResult({
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
  }

  if (
    command.expectedPhase !== undefined &&
    command.expectedPhase !== state.phase
  ) {
    return errorResult({
      code: "CONFLICT_ACTION",
      message: `Expected phase ${command.expectedPhase}, but current phase is ${state.phase}`,
      retryable: false,
    });
  }

  if (
    command.expectedDayNumber !== undefined &&
    command.expectedDayNumber !== state.dayNumber
  ) {
    return errorResult({
      code: "CONFLICT_ACTION",
      message: `Expected day ${command.expectedDayNumber}, but current day is ${state.dayNumber}`,
      retryable: false,
    });
  }

  if (
    state.phase !== "night" &&
    state.phase !== "day" &&
    state.phase !== "vote"
  ) {
    return errorResult({
      code: "FORBIDDEN_PHASE",
      message: `Invalid playing phase: ${state.phase}`,
      retryable: false,
    });
  }

  switch (state.phase) {
    case "night": {
      const resolved = resolveNight(state, nowMs);
      return {
        ok: true,
        state: resolved.state,
        emittedEvents: resolved.emittedEvents,
        deduplicated: false,
      };
    }
    case "day": {
      const resolved = resolveDay(state, nowMs);
      return {
        ok: true,
        state: resolved.state,
        emittedEvents: resolved.emittedEvents,
        deduplicated: false,
      };
    }
    case "vote": {
      const resolved = resolveVote(state, nowMs);
      return {
        ok: true,
        state: resolved.state,
        emittedEvents: resolved.emittedEvents,
        deduplicated: false,
      };
    }
    default: {
      const _exhaustive: never = state.phase;
      return _exhaustive;
    }
  }
}

function handleCloseEpilogue(state: VillageState): EngineResult {
  if (state.status !== "epilogue") {
    if (state.status === "archived" || state.status === "abandoned") {
      return errorResult({
        code: "VILLAGE_ENDED",
        message: "Village is already archived or abandoned",
        retryable: false,
      });
    }
    return errorResult({
      code: "FORBIDDEN_PHASE",
      message: "Can only close epilogue when village status is epilogue",
      retryable: false,
    });
  }

  const nextState: VillageState = {
    ...state,
    status: "archived",
    phaseEndsAtMs: null,
  };

  return {
    ok: true,
    state: nextState,
    emittedEvents: [],
    deduplicated: false,
  };
}

function handleAbandonVillage(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "abandon_village" }>,
): EngineResult {
  if (
    state.status === "epilogue" ||
    state.status === "archived" ||
    state.status === "abandoned"
  ) {
    return errorResult({
      code: "VILLAGE_ENDED",
      message: "Village has already ended",
      retryable: false,
    });
  }

  if (
    command.actor !== "system" &&
    command.actor.userId !== state.creatorUserId
  ) {
    return errorResult({
      code: "FORBIDDEN_ROLE",
      message: "Only the creator or system can abandon the village",
      retryable: false,
    });
  }

  const nextState: VillageState = {
    ...state,
    status: "abandoned",
    phaseEndsAtMs: null,
  };

  return {
    ok: true,
    state: nextState,
    emittedEvents: [],
    deduplicated: false,
  };
}

function executeCommand(
  state: VillageState,
  command: VillageCommand,
  nowMs: number,
  options?: ApplyCommandOptions,
): EngineResult {
  switch (command.kind) {
    case "join_village":
      return handleJoinVillage(state, command, nowMs);
    case "leave_village":
      return handleLeaveVillage(state, command, nowMs);
    case "start_game":
      return handleStartGame(state, command, nowMs);
    case "update_village_settings":
      return handleUpdateVillageSettings(state, command, nowMs);
    case "post_speech":
      return handlePostSpeech(state, command, nowMs, options);
    case "cast_vote":
      return handleCastVote(state, command, nowMs);
    case "submit_night_action":
      return handleSubmitNightAction(state, command, nowMs);
    case "advance_phase":
      return handleAdvancePhase(state, command, nowMs);
    case "close_epilogue":
      return handleCloseEpilogue(state);
    case "abandon_village":
      return handleAbandonVillage(state, command);
    default: {
      const _exhaustive: never = command;
      return _exhaustive;
    }
  }
}

export function applyCommand(
  state: VillageState,
  command: VillageCommand,
  nowMs: number,
  options?: ApplyCommandOptions,
): EngineResult {
  if (!Number.isFinite(nowMs)) {
    return errorResult({
      code: "VALIDATION_ERROR",
      message: "nowMs must be a finite number",
      retryable: false,
    });
  }

  const cacheKey = getActionCacheKey(command);
  const fingerprint =
    cacheKey !== null ? computeCommandFingerprint(command) : null;

  if (cacheKey !== null && fingerprint !== null) {
    const cached = state.processedActions[cacheKey];
    if (cached !== undefined) {
      if (cached.fingerprint === fingerprint) {
        return {
          ok: true,
          state,
          emittedEvents: cached.emittedEvents,
          deduplicated: true,
        };
      }
      return errorResult({
        code: "CONFLICT_ACTION",
        message: "clientActionId already used with different parameters",
        retryable: false,
      });
    }
  }

  const result = executeCommand(state, command, nowMs, options);
  if (!result.ok) {
    return result;
  }

  if (cacheKey !== null && fingerprint !== null) {
    const nextState: VillageState = {
      ...result.state,
      processedActions: {
        ...result.state.processedActions,
        [cacheKey]: {
          fingerprint,
          emittedEvents: result.emittedEvents,
        },
      },
    };
    return {
      ok: true,
      state: nextState,
      emittedEvents: result.emittedEvents,
      deduplicated: false,
    };
  }

  return result;
}

export function areAllAlivePlayersVoted(state: VillageState): boolean {
  if (state.status !== "playing" || state.phase !== "vote") {
    return false;
  }
  let aliveCount = 0;
  for (const player of state.players) {
    if (!player.alive) {
      continue;
    }
    aliveCount += 1;
    if (state.votes[player.playerId] === undefined) {
      return false;
    }
  }
  return aliveCount > 0;
}
