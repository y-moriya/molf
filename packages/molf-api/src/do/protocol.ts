import {
  type AbilityHistoryRecord,
  type ApiError,
  type CreateVillageInput,
  type EventSeq,
  type GameEventEnvelope,
  isPlainObject,
  type LatestVoteTally,
  type PersonaId,
  type Principal,
  type ProcessedActionRecord,
  parseClientActionId,
  parseEventSeq,
  parsePersonaId,
  parsePlayerId,
  parseUserId,
  parseVillageId,
  type RoleId,
  type Viewer,
  type VillageCommand,
  type VillageState,
} from "@molf/engine";
import { DEFAULT_EPILOGUE_DURATION_MS } from "../env";
import {
  errorCodeToHttpStatus,
  isNonNegativeSafeInt,
  isPositiveSafeInt,
  parseGameEventEnvelope,
  parseJsonUnknown,
  parseNightActionKind,
  parseParticipantKind,
  parseRawRoleComposition,
  parseRoleId,
  parseSpeechChannel,
  parseViewer,
} from "../validation";

export interface LoadedVillage {
  readonly state: VillageState;
  readonly epilogueDurationMs: number;
}

export type WsConnectionMode = "ui" | "wait";

export interface WsAttachment {
  readonly viewer: Viewer;
  readonly lastAckSeq: number;
  readonly mode: WsConnectionMode;
}

export type ScheduledTaskRow = {
  readonly task_id: string;
  readonly task_type: string;
  readonly expected_status: string;
  readonly expected_phase: string | null;
  readonly expected_day: number | null;
  readonly fire_at: number;
};

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

export function errorResponse(error: ApiError): Response {
  return jsonResponse(error, errorCodeToHttpStatus(error.code));
}

export function validationErrorResponse(message: string): Response {
  return errorResponse({
    code: "VALIDATION_ERROR",
    message,
    retryable: false,
  });
}

export function parseWsAttachment(raw: unknown): WsAttachment {
  if (isPlainObject(raw)) {
    const viewer = parseViewer(raw.viewer);
    const lastAckSeq = isNonNegativeSafeInt(raw.lastAckSeq)
      ? raw.lastAckSeq
      : 0;
    const mode: WsConnectionMode = raw.mode === "wait" ? "wait" : "ui";
    if (viewer !== null) {
      return { viewer, lastAckSeq, mode };
    }
  }
  return {
    viewer: { kind: "unauthenticated" },
    lastAckSeq: 0,
    mode: "ui",
  };
}

export function parsePrincipal(raw: unknown): Principal | null {
  if (!isPlainObject(raw) || typeof raw.userId !== "string") {
    return null;
  }
  const userId = parseUserId(raw.userId);
  if (userId === null) {
    return null;
  }
  if (raw.authMethod !== "discord_oauth" && raw.authMethod !== "api_token") {
    return null;
  }
  if (raw.tokenId !== undefined && typeof raw.tokenId !== "string") {
    return null;
  }
  return {
    userId,
    authMethod: raw.authMethod,
    ...(raw.tokenId !== undefined ? { tokenId: raw.tokenId } : {}),
  };
}

function parseOptionalPositiveSafeInt(
  value: unknown,
): number | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  return isPositiveSafeInt(value) ? value : null;
}

function parseOptionalNonNegativeSafeInt(
  value: unknown,
): number | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  return isNonNegativeSafeInt(value) ? value : null;
}

export function parseCreateInput(raw: unknown): {
  readonly input: CreateVillageInput;
  readonly epilogueDurationMs: number;
} | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.villageId !== "string" ||
    typeof raw.creatorUserId !== "string" ||
    typeof raw.name !== "string" ||
    typeof raw.rngSeed !== "number" ||
    !Number.isFinite(raw.rngSeed)
  ) {
    return null;
  }
  const villageId = parseVillageId(raw.villageId);
  const creatorUserId = parseUserId(raw.creatorUserId);
  const roleComposition = parseRawRoleComposition(raw.roleComposition);
  if (
    villageId === null ||
    creatorUserId === null ||
    roleComposition === null
  ) {
    return null;
  }

  const dayDurationMs = parseOptionalPositiveSafeInt(raw.dayDurationMs);
  const voteDurationMs = parseOptionalPositiveSafeInt(raw.voteDurationMs);
  const nightDurationMs = parseOptionalPositiveSafeInt(raw.nightDurationMs);
  const speechCooldownMs = parseOptionalNonNegativeSafeInt(
    raw.speechCooldownMs,
  );
  const maxSpeechLength = parseOptionalPositiveSafeInt(raw.maxSpeechLength);
  const maxDailySpeeches = parseOptionalPositiveSafeInt(raw.maxDailySpeeches);
  const epilogueDurationOpt = parseOptionalPositiveSafeInt(
    raw.epilogueDurationMs,
  );
  if (
    dayDurationMs === null ||
    voteDurationMs === null ||
    nightDurationMs === null ||
    speechCooldownMs === null ||
    maxSpeechLength === null ||
    maxDailySpeeches === null ||
    epilogueDurationOpt === null
  ) {
    return null;
  }
  const epilogueDurationMs =
    epilogueDurationOpt ?? DEFAULT_EPILOGUE_DURATION_MS;

  const input: CreateVillageInput = {
    villageId,
    creatorUserId,
    name: raw.name,
    roleComposition,
    rngSeed: raw.rngSeed,
    ...(typeof raw.openVote === "boolean" ? { openVote: raw.openVote } : {}),
    ...(typeof raw.dummyDisplayName === "string"
      ? { dummyDisplayName: raw.dummyDisplayName }
      : {}),
    ...(dayDurationMs !== undefined ? { dayDurationMs } : {}),
    ...(voteDurationMs !== undefined ? { voteDurationMs } : {}),
    ...(nightDurationMs !== undefined ? { nightDurationMs } : {}),
    ...(speechCooldownMs !== undefined ? { speechCooldownMs } : {}),
    ...(maxSpeechLength !== undefined ? { maxSpeechLength } : {}),
    ...(maxDailySpeeches !== undefined ? { maxDailySpeeches } : {}),
  };

  return { input, epilogueDurationMs };
}

export function parseVillageCommand(raw: unknown): VillageCommand | null {
  if (!isPlainObject(raw) || typeof raw.kind !== "string") {
    return null;
  }
  switch (raw.kind) {
    case "join_village": {
      if (
        typeof raw.clientActionId !== "string" ||
        typeof raw.displayName !== "string"
      ) {
        return null;
      }
      const participantKind = parseParticipantKind(raw.participantKind);
      if (
        participantKind !== "human" &&
        participantKind !== "ai_agent" &&
        participantKind !== "bot"
      ) {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      if (clientActionId === null || actor === null) {
        return null;
      }
      let personaId: PersonaId | undefined;
      if (raw.personaId !== undefined) {
        if (typeof raw.personaId !== "string") {
          return null;
        }
        const parsed = parsePersonaId(raw.personaId);
        if (parsed === null) {
          return null;
        }
        personaId = parsed;
      }
      let hopeRole: RoleId | undefined;
      if (raw.hopeRole !== undefined) {
        const parsed = parseRoleId(raw.hopeRole);
        if (parsed === null) {
          return null;
        }
        hopeRole = parsed;
      }
      return {
        kind: "join_village",
        clientActionId,
        actor,
        displayName: raw.displayName,
        participantKind,
        personaId,
        hopeRole,
      };
    }
    case "leave_village": {
      if (typeof raw.clientActionId !== "string") {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      if (clientActionId === null || actor === null) {
        return null;
      }
      return {
        kind: "leave_village",
        clientActionId,
        actor,
      };
    }
    case "start_game": {
      if (typeof raw.clientActionId !== "string") {
        return null;
      }
      if (
        raw.startedByAdmin !== undefined &&
        typeof raw.startedByAdmin !== "boolean"
      ) {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      if (clientActionId === null || actor === null) {
        return null;
      }
      return {
        kind: "start_game",
        clientActionId,
        actor,
        startedByAdmin: raw.startedByAdmin === true,
      };
    }
    case "post_speech": {
      if (
        typeof raw.clientActionId !== "string" ||
        typeof raw.content !== "string"
      ) {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      const channel = parseSpeechChannel(raw.channel);
      if (clientActionId === null || actor === null || channel === null) {
        return null;
      }
      let replyToSeq: EventSeq | undefined;
      if (raw.replyToSeq !== undefined) {
        if (typeof raw.replyToSeq !== "number") {
          return null;
        }
        const parsed = parseEventSeq(raw.replyToSeq);
        if (parsed === null) {
          return null;
        }
        replyToSeq = parsed;
      }
      return {
        kind: "post_speech",
        clientActionId,
        actor,
        channel,
        content: raw.content,
        replyToSeq,
      };
    }
    case "cast_vote": {
      if (
        typeof raw.clientActionId !== "string" ||
        typeof raw.targetPlayerId !== "string"
      ) {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      const targetPlayerId = parsePlayerId(raw.targetPlayerId);
      if (
        clientActionId === null ||
        actor === null ||
        targetPlayerId === null
      ) {
        return null;
      }
      return {
        kind: "cast_vote",
        clientActionId,
        actor,
        targetPlayerId,
      };
    }
    case "submit_night_action": {
      if (
        typeof raw.clientActionId !== "string" ||
        typeof raw.targetPlayerId !== "string"
      ) {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      const targetPlayerId = parsePlayerId(raw.targetPlayerId);
      const actionKind = parseNightActionKind(raw.actionKind);
      if (
        clientActionId === null ||
        actor === null ||
        targetPlayerId === null ||
        actionKind === null
      ) {
        return null;
      }
      return {
        kind: "submit_night_action",
        clientActionId,
        actor,
        actionKind,
        targetPlayerId,
      };
    }
    case "update_village_settings": {
      if (typeof raw.clientActionId !== "string") {
        return null;
      }
      const clientActionId = parseClientActionId(raw.clientActionId);
      const actor = parsePrincipal(raw.actor);
      if (clientActionId === null || actor === null) {
        return null;
      }
      const dayDurationMs = parseOptionalPositiveSafeInt(raw.dayDurationMs);
      const voteDurationMs = parseOptionalPositiveSafeInt(raw.voteDurationMs);
      const nightDurationMs = parseOptionalPositiveSafeInt(raw.nightDurationMs);
      if (
        dayDurationMs === null ||
        voteDurationMs === null ||
        nightDurationMs === null
      ) {
        return null;
      }
      if (raw.openVote !== undefined && typeof raw.openVote !== "boolean") {
        return null;
      }
      let roleComposition: Readonly<Record<RoleId, number>> | undefined;
      if (raw.roleComposition !== undefined) {
        const parsed = parseRawRoleComposition(raw.roleComposition);
        if (parsed === null) {
          return null;
        }
        roleComposition = parsed;
      }
      return {
        kind: "update_village_settings",
        clientActionId,
        actor,
        dayDurationMs,
        voteDurationMs,
        nightDurationMs,
        openVote: typeof raw.openVote === "boolean" ? raw.openVote : undefined,
        roleComposition,
      };
    }
    default:
      return null;
  }
}

export function parseProcessedActionRow(
  raw: { fingerprint: string; emitted_events_json: string } | undefined,
): ProcessedActionRecord | null {
  if (raw === undefined) {
    return null;
  }
  const parsed = parseJsonUnknown(raw.emitted_events_json);
  if (!Array.isArray(parsed)) {
    return null;
  }
  const emittedEvents: GameEventEnvelope[] = [];
  for (const item of parsed) {
    const env = parseGameEventEnvelope(item);
    if (env === null) {
      return null;
    }
    emittedEvents.push(env);
  }
  return {
    fingerprint: raw.fingerprint,
    emittedEvents,
  };
}

export function reconstructLegacyAggregates(
  state: VillageState,
  events: readonly GameEventEnvelope[],
): {
  readonly abilityRecords: readonly AbilityHistoryRecord[];
  readonly latestVoteTally?: LatestVoteTally | undefined;
} {
  const abilityRecords: AbilityHistoryRecord[] = [];
  let latestVoteTally: LatestVoteTally | undefined;
  for (const envelope of events) {
    const payload = envelope.payload;
    if (payload.kind === "fortune_result") {
      abilityRecords.push({
        dayNumber: envelope.dayNumber,
        actorPlayerId: payload.seerPlayerId,
        kind: "fortune",
        targetPlayerId: payload.targetPlayerId,
        result: payload.result,
      });
    } else if (payload.kind === "medium_result") {
      abilityRecords.push({
        dayNumber: envelope.dayNumber,
        actorPlayerId: payload.mediumPlayerId,
        kind: "medium",
        targetPlayerId: payload.executedPlayerId,
        result: payload.result,
      });
    } else if (payload.kind === "guard_submitted") {
      abilityRecords.push({
        dayNumber: envelope.dayNumber,
        actorPlayerId: payload.bodyguardPlayerId,
        kind: "guard",
        targetPlayerId: payload.targetPlayerId,
      });
    } else if (
      payload.kind === "vote_tallied" &&
      state.status === "playing" &&
      state.phase === "night" &&
      envelope.dayNumber === state.dayNumber
    ) {
      latestVoteTally = {
        dayNumber: envelope.dayNumber,
        counts: payload.counts,
        ballots: payload.ballots,
      };
    }
  }
  return { abilityRecords, latestVoteTally };
}
