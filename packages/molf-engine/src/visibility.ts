import { findPlayerByUserId } from "./helpers";
import { ROLE_METADATA } from "./roles";
import type {
  EventSeq,
  GameEvent,
  GameEventEnvelope,
  PlayerId,
  PlayerState,
  PrivateAbilityHistoryEntry,
  SpeechChannel,
  TrustedSystemState,
  Viewer,
  VillageState,
  VisibleEvent,
  VisibleGameEvent,
} from "./types";

function findViewerPlayer(
  state: VillageState,
  viewer: Viewer,
): PlayerState | null {
  if (viewer.kind === "unauthenticated") {
    return null;
  }
  return findPlayerByUserId(state.players, viewer.userId);
}

function isEpilogueOrArchived(state: VillageState): boolean {
  return state.status === "epilogue" || state.status === "archived";
}

function maskPayloadForPlaying(
  payload: GameEvent,
  state: VillageState,
): VisibleGameEvent {
  if (payload.kind === "player_joined") {
    return {
      kind: "player_joined",
      playerId: payload.playerId,
      userId: null,
      displayName: payload.displayName,
      participantKind: payload.participantKind,
    };
  }
  if (payload.kind === "vote_tallied" && !state.config.openVote) {
    return {
      kind: "vote_tallied",
      counts: payload.counts,
      ballots: [],
    };
  }
  if (payload.kind === "day_digest" && !state.config.openVote) {
    return {
      ...payload,
      voteBallots: [],
    };
  }
  return payload;
}

function projectEventForViewerWithPlayer(
  envelope: GameEventEnvelope,
  viewerPlayer: PlayerState | null,
  state: VillageState,
  fullReveal: boolean,
): VisibleEvent | null {
  if (envelope.payload.kind === "speech_wolf_howl") {
    return null;
  }

  if (fullReveal) {
    return {
      seq: envelope.seq,
      villageId: envelope.villageId,
      occurredAt: envelope.occurredAt,
      phase: envelope.phase,
      dayNumber: envelope.dayNumber,
      payload: envelope.payload,
    };
  }

  const visibility = envelope.visibility;

  switch (visibility.kind) {
    case "public": {
      return {
        seq: envelope.seq,
        villageId: envelope.villageId,
        occurredAt: envelope.occurredAt,
        phase: envelope.phase,
        dayNumber: envelope.dayNumber,
        payload: maskPayloadForPlaying(envelope.payload, state),
      };
    }
    case "player": {
      if (
        viewerPlayer === null ||
        viewerPlayer.playerId !== visibility.playerId
      ) {
        return null;
      }
      return {
        seq: envelope.seq,
        villageId: envelope.villageId,
        occurredAt: envelope.occurredAt,
        phase: envelope.phase,
        dayNumber: envelope.dayNumber,
        payload: envelope.payload,
      };
    }
    case "wolves": {
      if (
        viewerPlayer === null ||
        !viewerPlayer.alive ||
        viewerPlayer.role !== "werewolf"
      ) {
        return null;
      }
      return {
        seq: envelope.seq,
        villageId: envelope.villageId,
        occurredAt: envelope.occurredAt,
        phase: envelope.phase,
        dayNumber: envelope.dayNumber,
        payload: envelope.payload,
      };
    }
    case "medium": {
      if (
        envelope.payload.kind !== "medium_result" ||
        viewerPlayer === null ||
        viewerPlayer.playerId !== envelope.payload.mediumPlayerId
      ) {
        return null;
      }
      return {
        seq: envelope.seq,
        villageId: envelope.villageId,
        occurredAt: envelope.occurredAt,
        phase: envelope.phase,
        dayNumber: envelope.dayNumber,
        payload: envelope.payload,
      };
    }
    case "dead": {
      if (viewerPlayer === null || viewerPlayer.alive) {
        return null;
      }
      return {
        seq: envelope.seq,
        villageId: envelope.villageId,
        occurredAt: envelope.occurredAt,
        phase: envelope.phase,
        dayNumber: envelope.dayNumber,
        payload: envelope.payload,
      };
    }
    case "epilogue_only": {
      return null;
    }
    default: {
      const _exhaustive: never = visibility;
      return _exhaustive;
    }
  }
}

export function projectEventForViewer(
  envelope: GameEventEnvelope,
  viewer: Viewer,
  state: VillageState,
): VisibleEvent | null {
  const fullReveal = isEpilogueOrArchived(state);
  const viewerPlayer = fullReveal ? null : findViewerPlayer(state, viewer);
  return projectEventForViewerWithPlayer(
    envelope,
    viewerPlayer,
    state,
    fullReveal,
  );
}

export function projectEventsForViewer(
  envelopes: readonly GameEventEnvelope[],
  viewer: Viewer,
  state: VillageState,
): readonly VisibleEvent[] {
  const fullReveal = isEpilogueOrArchived(state);
  const viewerPlayer = fullReveal ? null : findViewerPlayer(state, viewer);
  const result: VisibleEvent[] = [];
  for (const envelope of envelopes) {
    const projected = projectEventForViewerWithPlayer(
      envelope,
      viewerPlayer,
      state,
      fullReveal,
    );
    if (projected !== null) {
      result.push(projected);
    }
  }
  return result;
}

export function canReferenceEnvelope(
  targetEnvelope: GameEventEnvelope,
  channel: SpeechChannel,
  viewer: Viewer,
  state: VillageState,
): boolean {
  const visible = projectEventForViewer(targetEnvelope, viewer, state);
  if (visible === null) {
    return false;
  }

  if (isEpilogueOrArchived(state)) {
    return true;
  }

  const targetScope = targetEnvelope.visibility.kind;
  switch (channel) {
    case "public":
      return targetScope === "public";
    case "wolf":
      return targetScope === "public" || targetScope === "wolves";
    case "grave":
      return targetScope === "public" || targetScope === "dead";
    case "monologue":
      return true;
    default: {
      const _exhaustive: never = channel;
      return _exhaustive;
    }
  }
}

function findEventBySeq(
  events: readonly GameEventEnvelope[],
  seq: EventSeq,
): GameEventEnvelope | null {
  let lo = 0;
  let hi = events.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const candidate = events[mid];
    if (candidate === undefined) {
      break;
    }
    if (candidate.seq === seq) {
      return candidate;
    }
    if (candidate.seq < seq) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const candidate = events[i];
    if (candidate !== undefined && candidate.seq === seq) {
      return candidate;
    }
  }
  return null;
}

export function canReferenceSeq(
  replyToSeq: EventSeq,
  channel: SpeechChannel,
  viewer: Viewer,
  state: VillageState,
): boolean {
  const targetEnvelope = findEventBySeq(state.events, replyToSeq);
  if (targetEnvelope === null) {
    return false;
  }
  return canReferenceEnvelope(targetEnvelope, channel, viewer, state);
}

function canViewerActAtNight(
  player: PlayerState,
  state: VillageState,
): boolean {
  if (!player.alive || player.role === null) {
    return false;
  }
  const minDay = ROLE_METADATA[player.role].minNightActionDay;
  return minDay !== null && state.dayNumber >= minDay;
}

export function projectStateForViewer(
  state: VillageState,
  viewer: Viewer,
): TrustedSystemState {
  const viewerPlayer = findViewerPlayer(state, viewer);
  const fullReveal = isEpilogueOrArchived(state);
  const viewerIsAliveWolf =
    viewerPlayer?.alive === true && viewerPlayer.role === "werewolf";

  const wolfMateIds: PlayerId[] = [];
  if (
    viewerPlayer !== null &&
    viewerPlayer.role === "werewolf" &&
    (viewerPlayer.alive || fullReveal)
  ) {
    for (const player of state.players) {
      if (
        player.role === "werewolf" &&
        player.playerId !== viewerPlayer.playerId
      ) {
        wolfMateIds.push(player.playerId);
      }
    }
  }

  const projectedPlayers = state.players.map((player) => {
    const isSelf =
      viewerPlayer !== null && player.playerId === viewerPlayer.playerId;
    const isVisibleWolfMate = viewerIsAliveWolf && player.role === "werewolf";
    const canSeeRole = fullReveal || isSelf || isVisibleWolfMate;

    const voted =
      state.status === "playing" && state.phase === "vote" && player.alive
        ? state.votes[player.playerId] !== undefined
        : null;

    const acted =
      state.status === "playing" &&
      state.phase === "night" &&
      isSelf &&
      canViewerActAtNight(player, state)
        ? state.nightActions[player.playerId] !== undefined
        : null;

    return {
      playerId: player.playerId,
      displayName: player.displayName,
      alive: player.alive,
      role: canSeeRole ? player.role : null,
      voted,
      acted,
      userId: fullReveal ? player.userId : null,
      // 参加種別は対戦中も開示する（アイコンの一貫性のため）。個人を特定する
      // userId と personaId は終局まで伏せる。
      participantKind: player.participantKind,
      personaId: fullReveal ? player.personaId : null,
    };
  });

  const privateAbilityHistory: PrivateAbilityHistoryEntry[] = [];
  if (state.abilityRecords !== undefined) {
    for (const record of state.abilityRecords) {
      if (
        fullReveal ||
        (viewerPlayer !== null &&
          record.actorPlayerId === viewerPlayer.playerId)
      ) {
        privateAbilityHistory.push({
          dayNumber: record.dayNumber,
          kind: record.kind,
          targetPlayerId: record.targetPlayerId,
          ...(record.result !== undefined ? { result: record.result } : {}),
        });
      }
    }
  } else {
    const guardIndexByKey = new Map<string, number>();
    for (const envelope of state.events) {
      const visible = projectEventForViewerWithPlayer(
        envelope,
        viewerPlayer,
        state,
        fullReveal,
      );
      if (visible === null) {
        continue;
      }
      const payload = visible.payload;
      switch (payload.kind) {
        case "fortune_result":
          privateAbilityHistory.push({
            dayNumber: visible.dayNumber,
            kind: "fortune",
            targetPlayerId: payload.targetPlayerId,
            result: payload.result,
          });
          break;
        case "medium_result":
          privateAbilityHistory.push({
            dayNumber: visible.dayNumber,
            kind: "medium",
            targetPlayerId: payload.executedPlayerId,
            result: payload.result,
          });
          break;
        case "guard_submitted": {
          const guardKey = `${visible.dayNumber}:${payload.bodyguardPlayerId}`;
          const entry: PrivateAbilityHistoryEntry = {
            dayNumber: visible.dayNumber,
            kind: "guard",
            targetPlayerId: payload.targetPlayerId,
          };
          const existingIndex = guardIndexByKey.get(guardKey);
          if (existingIndex !== undefined) {
            privateAbilityHistory[existingIndex] = entry;
          } else {
            guardIndexByKey.set(guardKey, privateAbilityHistory.length);
            privateAbilityHistory.push(entry);
          }
          break;
        }
        default:
          break;
      }
    }
  }

  return {
    villageId: state.villageId,
    creatorUserId: state.creatorUserId,
    status: state.status,
    phase: state.phase,
    dayNumber: state.dayNumber,
    phaseEndsAt:
      state.phaseEndsAtMs !== null
        ? new Date(state.phaseEndsAtMs).toISOString()
        : null,
    you: {
      playerId: viewerPlayer !== null ? viewerPlayer.playerId : null,
      alive: viewerPlayer !== null ? viewerPlayer.alive : null,
      role: viewerPlayer !== null ? viewerPlayer.role : null,
      wolfMateIds,
      ...(viewerPlayer !== null
        ? { dailySpeechCount: viewerPlayer.dailySpeechCount }
        : {}),
    },
    players: projectedPlayers,
    config: {
      roleComposition: { ...state.config.roleComposition },
      dayDurationMs: state.config.dayDurationMs,
      voteDurationMs: state.config.voteDurationMs,
      nightDurationMs: state.config.nightDurationMs,
      openVote: state.config.openVote,
    },
    dailyHistory: state.dailyHistory,
    privateAbilityHistory,
  };
}
