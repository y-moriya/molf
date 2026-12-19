import {
  handleCastVote,
  handlePostSpeech,
  handleSubmitNightAction,
} from "./commands/gameplay";
import {
  type CreateVillageInput,
  createVillage,
  handleJoinVillage,
  handleLeaveVillage,
  handleStartGame,
  handleUpdateVillageSettings,
} from "./commands/lobby";
import { errorResult } from "./helpers";
import { resolveDay, resolveNight, resolveVote } from "./resolution";
import type {
  ApplyCommandOptions,
  EngineResult,
  VillageCommand,
  VillageState,
} from "./types";

export { type CreateVillageInput, createVillage };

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
  let fingerprint: string | null = null;

  if (cacheKey !== null) {
    const cached = state.processedActions[cacheKey];
    if (cached !== undefined) {
      fingerprint = computeCommandFingerprint(command);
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

  if (cacheKey !== null) {
    fingerprint ??= computeCommandFingerprint(command);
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
