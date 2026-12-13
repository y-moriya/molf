import {
  type ApiError,
  type ArchivePlayerSummary,
  CAMP_IDS,
  type CampId,
  type DailyHistoryEntry,
  ERROR_CODES,
  type ErrorCode,
  EVENT_PHASES,
  type EventPhase,
  GAME_PHASES,
  type GamePhase,
  NIGHT_ACTION_KINDS,
  type NightActionKind,
  PARTICIPANT_KINDS,
  type ParticipantKind,
  type PersonaId,
  type PlayerId,
  parsePersonaId,
  parsePlayerId,
  parseUserId,
  ROLE_IDS,
  type RoleId,
  SPECIES_RESULTS,
  SPEECH_CHANNELS,
  type SpeciesResult,
  type SpeechChannel,
  type UserId,
  VILLAGE_STATUSES,
  type VillageConfig,
  type VillageStatus,
} from "@molf/engine";

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ApiError };

export const MAX_EVENTS_LIMIT = 500;

export function validationError(
  message: string,
  details?: Readonly<Record<string, unknown>>,
): {
  readonly ok: false;
  readonly error: ApiError;
} {
  return {
    ok: false,
    error: {
      code: "VALIDATION_ERROR",
      message,
      retryable: false,
      ...(details !== undefined ? { details } : {}),
    },
  };
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function parseJsonUnknown(text: string): unknown {
  return JSON.parse(text);
}

function parseTupleMember<const T extends readonly string[]>(
  tuple: T,
  value: unknown,
): T[number] | null {
  return typeof value === "string" && tuple.includes(value)
    ? (value as T[number])
    : null;
}

export function parseErrorCode(value: unknown): ErrorCode | null {
  return parseTupleMember(ERROR_CODES, value);
}

export function parseRoleId(value: unknown): RoleId | null {
  return parseTupleMember(ROLE_IDS, value);
}

export function parseParticipantKind(value: unknown): ParticipantKind | null {
  return parseTupleMember(PARTICIPANT_KINDS, value);
}

export function parseCampId(value: unknown): CampId | null {
  return parseTupleMember(CAMP_IDS, value);
}

export function parseSpeciesResult(value: unknown): SpeciesResult | null {
  return parseTupleMember(SPECIES_RESULTS, value);
}

export function parseVillageStatusValue(value: unknown): VillageStatus | null {
  return parseTupleMember(VILLAGE_STATUSES, value);
}

export function parseGamePhase(value: unknown): GamePhase | null {
  return parseTupleMember(GAME_PHASES, value);
}

export function parseEventPhase(value: unknown): EventPhase | null {
  return parseTupleMember(EVENT_PHASES, value);
}

export function parseSpeechChannel(value: unknown): SpeechChannel | null {
  return parseTupleMember(SPEECH_CHANNELS, value);
}

export function parseNightActionKind(value: unknown): NightActionKind | null {
  return parseTupleMember(NIGHT_ACTION_KINDS, value);
}

export function errorCodeToHttpStatus(code: ErrorCode): number {
  switch (code) {
    case "UNAUTHORIZED":
      return 401;
    case "FORBIDDEN_ROLE":
    case "FORBIDDEN_PHASE":
      return 403;
    case "RATE_LIMITED":
      return 429;
    case "INVALID_TARGET":
    case "VALIDATION_ERROR":
      return 400;
    case "CONFLICT_ACTION":
    case "VILLAGE_FULL":
    case "ALREADY_STARTED":
    case "VILLAGE_ENDED":
      return 409;
    case "NOT_FOUND":
      return 404;
    case "API_VERSION_MISMATCH":
      return 426;
    default: {
      const _exhaustive: never = code;
      return _exhaustive;
    }
  }
}

export function parseBoundedLimitQuery(
  raw: string | null,
  maxLimit: number,
  defaultLimit = 50,
): ValidationResult<number> {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: defaultLimit };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return validationError("limit must be a positive integer");
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return validationError("limit must be at least 1");
  }
  return { ok: true, value: Math.min(parsed, maxLimit) };
}

export function resolvePersistedParticipantKind(
  raw: Record<string, unknown>,
  isDummy: boolean,
): ParticipantKind | null {
  if (raw.participantKind !== undefined) {
    return parseParticipantKind(raw.participantKind);
  }
  if (typeof raw.isBot === "boolean") {
    if (isDummy) {
      return "npc";
    }
    return raw.isBot ? "bot" : "human";
  }
  return null;
}

export function parsePlayerIdArray(raw: unknown): readonly PlayerId[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const result: PlayerId[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      return null;
    }
    const id = parsePlayerId(item);
    if (id === null) {
      return null;
    }
    result.push(id);
  }
  return result;
}

export function parseRawRoleComposition(
  raw: unknown,
): Readonly<Record<RoleId, number>> | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const counts: Record<RoleId, number> = {
    villager: 0,
    werewolf: 0,
    madman: 0,
    seer: 0,
    medium: 0,
    bodyguard: 0,
  };
  for (const role of ROLE_IDS) {
    const val = raw[role];
    if (!isNonNegativeSafeInt(val)) {
      return null;
    }
    counts[role] = val;
  }
  return counts;
}

export function parseVoteCountsAndBallots(
  rawCounts: unknown,
  rawBallots: unknown,
): {
  readonly counts: readonly {
    readonly targetPlayerId: PlayerId;
    readonly count: number;
  }[];
  readonly ballots: readonly {
    readonly voterPlayerId: PlayerId;
    readonly targetPlayerId: PlayerId;
  }[];
} | null {
  if (!Array.isArray(rawCounts) || !Array.isArray(rawBallots)) {
    return null;
  }
  const counts: {
    readonly targetPlayerId: PlayerId;
    readonly count: number;
  }[] = [];
  for (const item of rawCounts) {
    if (
      !isPlainObject(item) ||
      typeof item.targetPlayerId !== "string" ||
      !isNonNegativeSafeInt(item.count)
    ) {
      return null;
    }
    const targetPlayerId = parsePlayerId(item.targetPlayerId);
    if (targetPlayerId === null) {
      return null;
    }
    counts.push({ targetPlayerId, count: item.count });
  }
  const ballots: {
    readonly voterPlayerId: PlayerId;
    readonly targetPlayerId: PlayerId;
  }[] = [];
  for (const item of rawBallots) {
    if (
      !isPlainObject(item) ||
      typeof item.voterPlayerId !== "string" ||
      typeof item.targetPlayerId !== "string"
    ) {
      return null;
    }
    const voterPlayerId = parsePlayerId(item.voterPlayerId);
    const targetPlayerId = parsePlayerId(item.targetPlayerId);
    if (voterPlayerId === null || targetPlayerId === null) {
      return null;
    }
    ballots.push({ voterPlayerId, targetPlayerId });
  }
  return { counts, ballots };
}

export function parseVillageConfig(raw: unknown): VillageConfig | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const roleComposition = parseRawRoleComposition(raw.roleComposition);
  if (
    roleComposition === null ||
    typeof raw.name !== "string" ||
    typeof raw.openVote !== "boolean" ||
    typeof raw.dummyDisplayName !== "string" ||
    !isPositiveSafeInt(raw.dayDurationMs) ||
    !isPositiveSafeInt(raw.voteDurationMs) ||
    !isPositiveSafeInt(raw.nightDurationMs) ||
    !isNonNegativeSafeInt(raw.speechCooldownMs) ||
    !isPositiveSafeInt(raw.maxSpeechLength) ||
    !isPositiveSafeInt(raw.maxDailySpeeches)
  ) {
    return null;
  }
  return {
    name: raw.name,
    roleComposition,
    openVote: raw.openVote,
    dummyDisplayName: raw.dummyDisplayName,
    dayDurationMs: raw.dayDurationMs,
    voteDurationMs: raw.voteDurationMs,
    nightDurationMs: raw.nightDurationMs,
    speechCooldownMs: raw.speechCooldownMs,
    maxSpeechLength: raw.maxSpeechLength,
    maxDailySpeeches: raw.maxDailySpeeches,
  };
}

export function parseDailyHistoryArray(
  raw: unknown,
): readonly DailyHistoryEntry[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const entries: DailyHistoryEntry[] = [];
  for (const item of raw) {
    if (!isPlainObject(item) || !isNonNegativeSafeInt(item.dayNumber)) {
      return null;
    }
    let executedPlayerId: PlayerId | null = null;
    if (item.executedPlayerId !== null) {
      if (typeof item.executedPlayerId !== "string") {
        return null;
      }
      executedPlayerId = parsePlayerId(item.executedPlayerId);
      if (executedPlayerId === null) {
        return null;
      }
    }
    const victimPlayerIds = parsePlayerIdArray(item.victimPlayerIds);
    if (victimPlayerIds === null) {
      return null;
    }
    entries.push({
      dayNumber: item.dayNumber,
      executedPlayerId,
      victimPlayerIds,
    });
  }
  return entries;
}

export function parseArchivePlayerSummary(
  raw: unknown,
): ArchivePlayerSummary | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.playerId !== "string" ||
    typeof raw.displayName !== "string" ||
    typeof raw.isDummy !== "boolean" ||
    typeof raw.alive !== "boolean"
  ) {
    return null;
  }
  const participantKind = resolvePersistedParticipantKind(raw, raw.isDummy);
  if (participantKind === null) {
    return null;
  }
  const playerId = parsePlayerId(raw.playerId);
  if (playerId === null) {
    return null;
  }
  let userId: UserId | null = null;
  if (raw.userId !== null) {
    if (typeof raw.userId !== "string") {
      return null;
    }
    userId = parseUserId(raw.userId);
    if (userId === null) {
      return null;
    }
  }
  let personaId: PersonaId | null = null;
  if (raw.personaId !== null) {
    if (typeof raw.personaId !== "string") {
      return null;
    }
    personaId = parsePersonaId(raw.personaId);
    if (personaId === null) {
      return null;
    }
  }
  let role: RoleId | null = null;
  if (raw.role !== null) {
    role = parseRoleId(raw.role);
    if (role === null) {
      return null;
    }
  }
  let hopeRole: RoleId | null = null;
  if (raw.hopeRole !== null) {
    hopeRole = parseRoleId(raw.hopeRole);
    if (hopeRole === null) {
      return null;
    }
  }
  return {
    playerId,
    userId,
    personaId,
    displayName: raw.displayName,
    participantKind,
    isDummy: raw.isDummy,
    alive: raw.alive,
    role,
    hopeRole,
  };
}
