import {
  type AbilityHistoryRecord,
  type EventSeq,
  type GameEvent,
  type GameEventEnvelope,
  type LatestVoteTally,
  type PlayerId,
  type PlayerState,
  type ProcessedActionRecord,
  parseEventSeq,
  parsePlayerId,
  parseUserId,
  parseVillageId,
  type RoleId,
  type SpeciesResult,
  type SubmittedNightAction,
  type Viewer,
  type VillageState,
  type VisibilityScope,
} from "@molf/engine";
import {
  isNonNegativeSafeInt,
  isPlainObject,
  isPositiveSafeInt,
  parseArchivePlayerSummary,
  parseCampId,
  parseDailyHistoryArray,
  parseEventPhase,
  parseGamePhase,
  parseNightActionKind,
  parsePlayerIdArray,
  parseRawRoleComposition,
  parseRoleId,
  parseSpeciesResult,
  parseVillageConfig,
  parseVillageStatusValue,
  parseVoteCountsAndBallots,
  resolvePersistedParticipantKind,
} from "./common";

export function parseViewer(raw: unknown): Viewer | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (raw.kind === "unauthenticated") {
    return { kind: "unauthenticated" };
  }
  if (raw.kind === "user" && typeof raw.userId === "string") {
    const userId = parseUserId(raw.userId);
    if (userId !== null) {
      return { kind: "user", userId };
    }
  }
  return null;
}

function parseVisibilityScope(raw: unknown): VisibilityScope | null {
  if (!isPlainObject(raw) || typeof raw.kind !== "string") {
    return null;
  }
  switch (raw.kind) {
    case "public":
      return { kind: "public" };
    case "wolves":
      return { kind: "wolves" };
    case "medium":
      return { kind: "medium" };
    case "dead":
      return { kind: "dead" };
    case "epilogue_only":
      return { kind: "epilogue_only" };
    case "player": {
      if (typeof raw.playerId !== "string") {
        return null;
      }
      const playerId = parsePlayerId(raw.playerId);
      return playerId !== null ? { kind: "player", playerId } : null;
    }
    default:
      return null;
  }
}

function parseOptionalReplyToSeq(
  raw: Record<string, unknown>,
):
  | { readonly ok: true; readonly value: EventSeq | undefined }
  | { readonly ok: false } {
  if (raw.replyToSeq === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof raw.replyToSeq !== "number") {
    return { ok: false };
  }
  const seq = parseEventSeq(raw.replyToSeq);
  return seq !== null ? { ok: true, value: seq } : { ok: false };
}

function parseGameEvent(raw: unknown): GameEvent | null {
  if (!isPlainObject(raw) || typeof raw.kind !== "string") {
    return null;
  }
  switch (raw.kind) {
    case "village_created": {
      if (
        typeof raw.name !== "string" ||
        typeof raw.creatorUserId !== "string" ||
        !isPositiveSafeInt(raw.maxPlayers)
      ) {
        return null;
      }
      const creatorUserId = parseUserId(raw.creatorUserId);
      const roleComposition = parseRawRoleComposition(raw.roleComposition);
      if (creatorUserId === null || roleComposition === null) {
        return null;
      }
      return {
        kind: "village_created",
        name: raw.name,
        creatorUserId,
        maxPlayers: raw.maxPlayers,
        roleComposition,
      };
    }
    case "village_settings_updated": {
      if (
        !isPositiveSafeInt(raw.dayDurationMs) ||
        !isPositiveSafeInt(raw.voteDurationMs) ||
        !isPositiveSafeInt(raw.nightDurationMs) ||
        typeof raw.openVote !== "boolean"
      ) {
        return null;
      }
      const roleComposition = parseRawRoleComposition(raw.roleComposition);
      if (roleComposition === null) {
        return null;
      }
      return {
        kind: "village_settings_updated",
        dayDurationMs: raw.dayDurationMs,
        voteDurationMs: raw.voteDurationMs,
        nightDurationMs: raw.nightDurationMs,
        openVote: raw.openVote,
        roleComposition,
      };
    }
    case "player_joined": {
      if (
        typeof raw.playerId !== "string" ||
        typeof raw.userId !== "string" ||
        typeof raw.displayName !== "string"
      ) {
        return null;
      }
      const participantKind = resolvePersistedParticipantKind(raw, false);
      const playerId = parsePlayerId(raw.playerId);
      const userId = parseUserId(raw.userId);
      if (participantKind === null || playerId === null || userId === null) {
        return null;
      }
      return {
        kind: "player_joined",
        playerId,
        userId,
        displayName: raw.displayName,
        participantKind,
      };
    }
    case "player_left": {
      if (typeof raw.playerId !== "string") {
        return null;
      }
      const playerId = parsePlayerId(raw.playerId);
      if (
        playerId === null ||
        (raw.reason !== "voluntary" &&
          raw.reason !== "kicked" &&
          raw.reason !== "abandoned")
      ) {
        return null;
      }
      return {
        kind: "player_left",
        playerId,
        reason: raw.reason,
      };
    }
    case "game_started": {
      if (
        !Array.isArray(raw.participants) ||
        typeof raw.phaseEndsAt !== "string"
      ) {
        return null;
      }
      const initialPhase = parseGamePhase(raw.initialPhase);
      if (initialPhase === null) {
        return null;
      }
      const participants: {
        readonly playerId: PlayerId;
        readonly displayName: string;
      }[] = [];
      for (const item of raw.participants) {
        if (
          !isPlainObject(item) ||
          typeof item.playerId !== "string" ||
          typeof item.displayName !== "string"
        ) {
          return null;
        }
        const playerId = parsePlayerId(item.playerId);
        if (playerId === null) {
          return null;
        }
        participants.push({ playerId, displayName: item.displayName });
      }
      return {
        kind: "game_started",
        participants,
        initialPhase,
        phaseEndsAt: raw.phaseEndsAt,
      };
    }
    case "phase_changed": {
      const fromPhase = parseGamePhase(raw.fromPhase);
      const toPhase = parseGamePhase(raw.toPhase);
      if (
        fromPhase === null ||
        toPhase === null ||
        !isNonNegativeSafeInt(raw.dayNumber) ||
        typeof raw.phaseEndsAt !== "string"
      ) {
        return null;
      }
      return {
        kind: "phase_changed",
        fromPhase,
        toPhase,
        dayNumber: raw.dayNumber,
        phaseEndsAt: raw.phaseEndsAt,
      };
    }
    case "game_ended": {
      const winner = parseCampId(raw.winner);
      if (
        winner === null ||
        typeof raw.reason !== "string" ||
        !Array.isArray(raw.revealedRoles)
      ) {
        return null;
      }
      const revealedRoles: {
        readonly playerId: PlayerId;
        readonly role: RoleId;
        readonly alive: boolean;
      }[] = [];
      for (const item of raw.revealedRoles) {
        if (
          !isPlainObject(item) ||
          typeof item.playerId !== "string" ||
          typeof item.alive !== "boolean"
        ) {
          return null;
        }
        const playerId = parsePlayerId(item.playerId);
        const role = parseRoleId(item.role);
        if (playerId === null || role === null) {
          return null;
        }
        revealedRoles.push({ playerId, role, alive: item.alive });
      }
      return {
        kind: "game_ended",
        winner,
        reason: raw.reason,
        revealedRoles,
      };
    }
    case "speech_public":
    case "speech_wolf":
    case "speech_monologue":
    case "speech_grave": {
      if (
        typeof raw.speakerId !== "string" ||
        typeof raw.content !== "string"
      ) {
        return null;
      }
      const speakerId = parsePlayerId(raw.speakerId);
      const reply = parseOptionalReplyToSeq(raw);
      if (speakerId === null || !reply.ok) {
        return null;
      }
      return {
        kind: raw.kind,
        speakerId,
        content: raw.content,
        ...(reply.value !== undefined ? { replyToSeq: reply.value } : {}),
      };
    }
    case "speech_wolf_howl": {
      if (typeof raw.speakerId !== "string") {
        return null;
      }
      const speakerId = parsePlayerId(raw.speakerId);
      return speakerId !== null
        ? { kind: "speech_wolf_howl", speakerId }
        : null;
    }
    case "role_assigned": {
      if (typeof raw.playerId !== "string") {
        return null;
      }
      const playerId = parsePlayerId(raw.playerId);
      const role = parseRoleId(raw.role);
      return playerId !== null && role !== null
        ? { kind: "role_assigned", playerId, role }
        : null;
    }
    case "wolf_roster_revealed": {
      const wolfPlayerIds = parsePlayerIdArray(raw.wolfPlayerIds);
      return wolfPlayerIds !== null
        ? { kind: "wolf_roster_revealed", wolfPlayerIds }
        : null;
    }
    case "fortune_result": {
      if (
        typeof raw.seerPlayerId !== "string" ||
        typeof raw.targetPlayerId !== "string"
      ) {
        return null;
      }
      const seerPlayerId = parsePlayerId(raw.seerPlayerId);
      const targetPlayerId = parsePlayerId(raw.targetPlayerId);
      const result = parseSpeciesResult(raw.result);
      return seerPlayerId !== null && targetPlayerId !== null && result !== null
        ? { kind: "fortune_result", seerPlayerId, targetPlayerId, result }
        : null;
    }
    case "medium_result": {
      if (
        typeof raw.mediumPlayerId !== "string" ||
        typeof raw.executedPlayerId !== "string"
      ) {
        return null;
      }
      const mediumPlayerId = parsePlayerId(raw.mediumPlayerId);
      const executedPlayerId = parsePlayerId(raw.executedPlayerId);
      const result = parseSpeciesResult(raw.result);
      return mediumPlayerId !== null &&
        executedPlayerId !== null &&
        result !== null
        ? { kind: "medium_result", mediumPlayerId, executedPlayerId, result }
        : null;
    }
    case "guard_submitted": {
      if (
        typeof raw.bodyguardPlayerId !== "string" ||
        typeof raw.targetPlayerId !== "string"
      ) {
        return null;
      }
      const bodyguardPlayerId = parsePlayerId(raw.bodyguardPlayerId);
      const targetPlayerId = parsePlayerId(raw.targetPlayerId);
      return bodyguardPlayerId !== null && targetPlayerId !== null
        ? { kind: "guard_submitted", bodyguardPlayerId, targetPlayerId }
        : null;
    }
    case "night_action_submitted": {
      if (
        typeof raw.actorPlayerId !== "string" ||
        typeof raw.targetPlayerId !== "string"
      ) {
        return null;
      }
      const actorPlayerId = parsePlayerId(raw.actorPlayerId);
      const targetPlayerId = parsePlayerId(raw.targetPlayerId);
      const actionKind = parseNightActionKind(raw.actionKind);
      return actorPlayerId !== null &&
        targetPlayerId !== null &&
        actionKind !== null
        ? {
            kind: "night_action_submitted",
            actorPlayerId,
            actionKind,
            targetPlayerId,
          }
        : null;
    }
    case "vote_submitted": {
      if (
        typeof raw.voterPlayerId !== "string" ||
        typeof raw.targetPlayerId !== "string"
      ) {
        return null;
      }
      const voterPlayerId = parsePlayerId(raw.voterPlayerId);
      const targetPlayerId = parsePlayerId(raw.targetPlayerId);
      return voterPlayerId !== null && targetPlayerId !== null
        ? { kind: "vote_submitted", voterPlayerId, targetPlayerId }
        : null;
    }
    case "vote_tallied": {
      const parsed = parseVoteCountsAndBallots(raw.counts, raw.ballots);
      if (parsed === null) {
        return null;
      }
      return {
        kind: "vote_tallied",
        counts: parsed.counts,
        ballots: parsed.ballots,
      };
    }
    case "player_executed": {
      if (typeof raw.playerId !== "string") {
        return null;
      }
      const playerId = parsePlayerId(raw.playerId);
      return playerId !== null ? { kind: "player_executed", playerId } : null;
    }
    case "player_sudden_death": {
      if (typeof raw.playerId !== "string") {
        return null;
      }
      const playerId = parsePlayerId(raw.playerId);
      if (
        playerId === null ||
        (raw.reason !== "inactivity" && raw.reason !== "disconnect_timeout")
      ) {
        return null;
      }
      return { kind: "player_sudden_death", playerId, reason: raw.reason };
    }
    case "night_victims_revealed": {
      const victimPlayerIds = parsePlayerIdArray(raw.victimPlayerIds);
      return victimPlayerIds !== null
        ? { kind: "night_victims_revealed", victimPlayerIds }
        : null;
    }
    case "wolf_attack_selected": {
      if (
        typeof raw.selectedByPlayerId !== "string" ||
        typeof raw.targetPlayerId !== "string"
      ) {
        return null;
      }
      const selectedByPlayerId = parsePlayerId(raw.selectedByPlayerId);
      const targetPlayerId = parsePlayerId(raw.targetPlayerId);
      return selectedByPlayerId !== null && targetPlayerId !== null
        ? {
            kind: "wolf_attack_selected",
            selectedByPlayerId,
            targetPlayerId,
          }
        : null;
    }
    case "day_digest": {
      if (!isNonNegativeSafeInt(raw.dayNumber)) {
        return null;
      }
      let executedPlayerId: PlayerId | null = null;
      if (raw.executedPlayerId !== null) {
        if (typeof raw.executedPlayerId !== "string") {
          return null;
        }
        executedPlayerId = parsePlayerId(raw.executedPlayerId);
        if (executedPlayerId === null) {
          return null;
        }
      }
      const victimPlayerIds = parsePlayerIdArray(raw.victimPlayerIds);
      const alivePlayerIds = parsePlayerIdArray(raw.alivePlayerIds);
      const votes = parseVoteCountsAndBallots(raw.voteCounts, raw.voteBallots);
      if (
        victimPlayerIds === null ||
        alivePlayerIds === null ||
        votes === null
      ) {
        return null;
      }
      return {
        kind: "day_digest",
        dayNumber: raw.dayNumber,
        executedPlayerId,
        victimPlayerIds,
        voteCounts: votes.counts,
        voteBallots: votes.ballots,
        alivePlayerIds,
      };
    }
    case "system_message": {
      if (
        typeof raw.messageId !== "string" ||
        raw.messageId.length === 0 ||
        typeof raw.title !== "string" ||
        raw.title.length === 0 ||
        typeof raw.body !== "string" ||
        raw.body.length === 0 ||
        (raw.expiresAt !== null && typeof raw.expiresAt !== "string")
      ) {
        return null;
      }
      return {
        kind: "system_message",
        messageId: raw.messageId,
        title: raw.title,
        body: raw.body,
        expiresAt: raw.expiresAt,
      };
    }
    default:
      return null;
  }
}

export function parseGameEventEnvelope(raw: unknown): GameEventEnvelope | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.seq !== "number" ||
    typeof raw.villageId !== "string" ||
    typeof raw.occurredAt !== "string" ||
    !isNonNegativeSafeInt(raw.dayNumber)
  ) {
    return null;
  }
  const seq = parseEventSeq(raw.seq);
  const villageId = parseVillageId(raw.villageId);
  const phase = parseEventPhase(raw.phase);
  const visibility = parseVisibilityScope(raw.visibility);
  const payload = parseGameEvent(raw.payload);
  if (
    seq === null ||
    villageId === null ||
    phase === null ||
    visibility === null ||
    payload === null
  ) {
    return null;
  }
  return {
    seq,
    villageId,
    occurredAt: raw.occurredAt,
    phase,
    dayNumber: raw.dayNumber,
    visibility,
    payload,
  };
}

function parsePlayerState(raw: unknown): PlayerState | null {
  const base = parseArchivePlayerSummary(raw);
  if (base === null || !isPlainObject(raw)) {
    return null;
  }
  if (!isNonNegativeSafeInt(raw.dailySpeechCount)) {
    return null;
  }
  if (
    raw.lastSpeechAtMs !== null &&
    (typeof raw.lastSpeechAtMs !== "number" ||
      !Number.isFinite(raw.lastSpeechAtMs))
  ) {
    return null;
  }
  return {
    ...base,
    dailySpeechCount: raw.dailySpeechCount,
    lastSpeechAtMs: raw.lastSpeechAtMs,
  };
}

function parseAbilityRecordsArray(
  raw: unknown,
): readonly AbilityHistoryRecord[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const records: AbilityHistoryRecord[] = [];
  for (const item of raw) {
    if (!isPlainObject(item) || !isNonNegativeSafeInt(item.dayNumber)) {
      return null;
    }
    if (
      typeof item.actorPlayerId !== "string" ||
      typeof item.targetPlayerId !== "string"
    ) {
      return null;
    }
    const actorPlayerId = parsePlayerId(item.actorPlayerId);
    const targetPlayerId = parsePlayerId(item.targetPlayerId);
    if (actorPlayerId === null || targetPlayerId === null) {
      return null;
    }
    if (
      item.kind !== "fortune" &&
      item.kind !== "medium" &&
      item.kind !== "guard"
    ) {
      return null;
    }
    let result: SpeciesResult | undefined;
    if (item.result !== undefined) {
      const parsedResult = parseSpeciesResult(item.result);
      if (parsedResult === null) {
        return null;
      }
      result = parsedResult;
    }
    records.push({
      dayNumber: item.dayNumber,
      actorPlayerId,
      kind: item.kind,
      targetPlayerId,
      ...(result !== undefined ? { result } : {}),
    });
  }
  return records;
}

function parseLatestVoteTally(raw: unknown): LatestVoteTally | null {
  if (!isPlainObject(raw) || !isNonNegativeSafeInt(raw.dayNumber)) {
    return null;
  }
  const parsed = parseVoteCountsAndBallots(raw.counts, raw.ballots);
  if (parsed === null) {
    return null;
  }
  return {
    dayNumber: raw.dayNumber,
    counts: parsed.counts,
    ballots: parsed.ballots,
  };
}

export function parseVillageStateSnapshot(
  raw: unknown,
  events: readonly GameEventEnvelope[],
): VillageState | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.villageId !== "string" ||
    typeof raw.creatorUserId !== "string" ||
    !isNonNegativeSafeInt(raw.dayNumber) ||
    typeof raw.rngState !== "number" ||
    !Number.isFinite(raw.rngState) ||
    !isPositiveSafeInt(raw.nextSeq) ||
    !isNonNegativeSafeInt(raw.nextPlayerIndex) ||
    !Array.isArray(raw.players) ||
    !isPlainObject(raw.votes) ||
    !isPlainObject(raw.nightActions)
  ) {
    return null;
  }
  if (
    raw.processedActions !== undefined &&
    !isPlainObject(raw.processedActions)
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
  if (
    raw.phaseEndsAtMs !== null &&
    (typeof raw.phaseEndsAtMs !== "number" ||
      !Number.isFinite(raw.phaseEndsAtMs))
  ) {
    return null;
  }

  const players: PlayerState[] = [];
  for (const p of raw.players) {
    const parsed = parsePlayerState(p);
    if (parsed === null) {
      return null;
    }
    players.push(parsed);
  }

  const votes: Record<PlayerId, PlayerId> = {};
  for (const [k, v] of Object.entries(raw.votes)) {
    if (typeof v !== "string") {
      return null;
    }
    const voter = parsePlayerId(k);
    const target = parsePlayerId(v);
    if (voter === null || target === null) {
      return null;
    }
    votes[voter] = target;
  }

  const nightActions: Record<PlayerId, SubmittedNightAction> = {};
  for (const [k, v] of Object.entries(raw.nightActions)) {
    const actor = parsePlayerId(k);
    if (
      actor === null ||
      !isPlainObject(v) ||
      typeof v.targetPlayerId !== "string"
    ) {
      return null;
    }
    const actionKind = parseNightActionKind(v.actionKind);
    const targetPlayerId = parsePlayerId(v.targetPlayerId);
    if (actionKind === null || targetPlayerId === null) {
      return null;
    }
    nightActions[actor] = { actionKind, targetPlayerId };
  }

  const processedActions: Record<string, ProcessedActionRecord> = {};
  if (isPlainObject(raw.processedActions)) {
    for (const [k, v] of Object.entries(raw.processedActions)) {
      if (
        !isPlainObject(v) ||
        typeof v.fingerprint !== "string" ||
        !Array.isArray(v.emittedEvents)
      ) {
        return null;
      }
      const emitted: GameEventEnvelope[] = [];
      for (const item of v.emittedEvents) {
        const env = parseGameEventEnvelope(item);
        if (env === null) {
          return null;
        }
        emitted.push(env);
      }
      processedActions[k] = {
        fingerprint: v.fingerprint,
        emittedEvents: emitted,
      };
    }
  }

  let abilityRecords: readonly AbilityHistoryRecord[] | undefined;
  if (raw.abilityRecords !== undefined) {
    const parsedAbility = parseAbilityRecordsArray(raw.abilityRecords);
    if (parsedAbility === null) {
      return null;
    }
    abilityRecords = parsedAbility;
  }

  let latestVoteTally: LatestVoteTally | undefined;
  if (raw.latestVoteTally !== undefined) {
    const parsedTally = parseLatestVoteTally(raw.latestVoteTally);
    if (parsedTally === null) {
      return null;
    }
    latestVoteTally = parsedTally;
  }

  return {
    villageId,
    creatorUserId,
    config,
    status,
    phase,
    dayNumber: raw.dayNumber,
    phaseEndsAtMs: raw.phaseEndsAtMs,
    rngState: raw.rngState,
    nextSeq: raw.nextSeq,
    nextPlayerIndex: raw.nextPlayerIndex,
    players,
    votes,
    nightActions,
    dailyHistory,
    events,
    processedActions,
    ...(abilityRecords !== undefined ? { abilityRecords } : {}),
    ...(latestVoteTally !== undefined ? { latestVoteTally } : {}),
  };
}
