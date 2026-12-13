import {
  assertPlayingPhase,
  errorResult,
  findPlayerById,
  findPlayerByUserId,
} from "../helpers";
import { buildEventEnvelope, upsertGuardAbilityRecord } from "../resolution";
import { ROLE_METADATA } from "../roles";
import type {
  AbilityHistoryRecord,
  ApplyCommandOptions,
  EngineResult,
  GameEvent,
  GameEventEnvelope,
  PlayerId,
  SpeechChannel,
  VillageCommand,
  VillageState,
  VisibilityScope,
} from "../types";
import { canReferenceEnvelope, canReferenceSeq } from "../visibility";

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

export function handlePostSpeech(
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

export function handleCastVote(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "cast_vote" }>,
  nowMs: number,
): EngineResult {
  const phaseError = assertPlayingPhase(
    state,
    "vote",
    "Voting is only allowed during vote phase",
  );
  if (phaseError !== null) {
    return phaseError;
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

export function handleSubmitNightAction(
  state: VillageState,
  command: Extract<VillageCommand, { readonly kind: "submit_night_action" }>,
  nowMs: number,
): EngineResult {
  const phaseError = assertPlayingPhase(
    state,
    "night",
    "Night actions are only allowed during night phase",
  );
  if (phaseError !== null) {
    return phaseError;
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
      nextAbilityRecords = upsertGuardAbilityRecord(state.abilityRecords, {
        dayNumber: state.dayNumber,
        actorPlayerId: actor.playerId,
        kind: "guard",
        targetPlayerId: target.playerId,
      });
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
