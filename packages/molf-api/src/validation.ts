import {
  type AbilityHistoryRecord,
  type ApiError,
  type CampId,
  type ClientActionId,
  type DailyHistoryEntry,
  type ErrorCode,
  type EventPhase,
  type EventSeq,
  type GameEvent,
  type GameEventEnvelope,
  type GamePhase,
  type JoinableParticipantKind,
  type LatestVoteTally,
  type NightActionKind,
  PARTICIPANT_KINDS,
  type ParticipantKind,
  type PersonaId,
  type PlayerId,
  type PlayerState,
  type ProcessedActionRecord,
  parseClientActionId,
  parseEventSeq,
  parsePersonaId,
  parsePlayerId,
  parseUserId,
  parseVillageId,
  ROLE_IDS,
  type RoleId,
  type SpeciesResult,
  type SpeechChannel,
  type SubmittedNightAction,
  type UserId,
  type Viewer,
  type VillageConfig,
  type VillageId,
  type VillageState,
  type VillageStatus,
  type VisibilityScope,
  validateRoleComposition,
} from "@molf/engine";
import {
  type PersonaDocument,
  parsePersonaDocument,
  VANILLA_PERSONA_ID,
} from "@molf/persona";
import type { ArchivePlayerSummary, ArchiveSummary } from "./env";

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ApiError };

export interface CreateVillageBody {
  readonly villageId?: VillageId | undefined;
  readonly name: string;
  readonly roleComposition: Readonly<Record<RoleId, number>>;
  readonly rngSeed?: number | undefined;
  readonly openVote?: boolean | undefined;
  readonly dummyDisplayName?: string | undefined;
  readonly dayDurationMs?: number | undefined;
  readonly voteDurationMs?: number | undefined;
  readonly nightDurationMs?: number | undefined;
  readonly epilogueDurationMs?: number | undefined;
  readonly speechCooldownMs?: number | undefined;
  readonly maxSpeechLength?: number | undefined;
  readonly maxDailySpeeches?: number | undefined;
  readonly clientActionId: ClientActionId;
}

export interface JoinVillageBody {
  readonly displayName: string;
  readonly participantKind: JoinableParticipantKind;
  readonly hopeRole?: RoleId | undefined;
  readonly personaId?: PersonaId | undefined;
  readonly avatarUrl?: string | undefined;
  readonly clientActionId: ClientActionId;
}

export interface SetAvatarUrlBody {
  readonly avatarUrl: string | null;
}

export interface LeaveVillageBody {
  readonly clientActionId: ClientActionId;
}

export interface StartVillageBody {
  readonly clientActionId: ClientActionId;
}

export interface UpdateVillageSettingsBody {
  readonly clientActionId: ClientActionId;
  readonly dayDurationMs?: number | undefined;
  readonly voteDurationMs?: number | undefined;
  readonly nightDurationMs?: number | undefined;
  readonly openVote?: boolean | undefined;
  readonly roleComposition?: Readonly<Record<RoleId, number>> | undefined;
}

export interface PostSpeechBody {
  readonly channel: SpeechChannel;
  readonly content: string;
  readonly replyToSeq?: EventSeq | undefined;
  readonly clientActionId: ClientActionId;
}

export interface CastVoteBody {
  readonly targetPlayerId: PlayerId;
  readonly clientActionId: ClientActionId;
}

export interface SubmitNightActionBody {
  readonly actionKind: NightActionKind;
  readonly targetPlayerId: PlayerId;
  readonly clientActionId: ClientActionId;
}

export interface SavePersonaBody {
  readonly persona: PersonaDocument;
  readonly setAsActive: boolean;
  readonly clientActionId: ClientActionId;
}

export interface CreateApiTokenBody {
  readonly name: string;
  readonly defaultPersonaId?: PersonaId | undefined;
}

export interface CreateDeviceCodeBody {
  readonly tokenName: string;
  readonly defaultPersonaId?: PersonaId | undefined;
}

export interface ExchangeDeviceCodeBody {
  readonly code: string;
}

function validationError(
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function parseRequiredClientActionId(
  obj: Record<string, unknown>,
): ValidationResult<ClientActionId> {
  if (typeof obj.clientActionId !== "string") {
    return validationError("clientActionId must be a non-empty string");
  }
  const parsed = parseClientActionId(obj.clientActionId);
  if (parsed === null) {
    return validationError("clientActionId is invalid");
  }
  return { ok: true, value: parsed };
}

function parseRoleId(value: unknown): RoleId | null {
  if (typeof value !== "string") {
    return null;
  }
  switch (value) {
    case "villager":
    case "werewolf":
    case "madman":
    case "seer":
    case "medium":
    case "bodyguard":
      return value;
    default:
      return null;
  }
}

function parseSpeechChannel(value: unknown): SpeechChannel | null {
  if (typeof value !== "string") {
    return null;
  }
  switch (value) {
    case "public":
    case "wolf":
    case "monologue":
    case "grave":
      return value;
    default:
      return null;
  }
}

function parseNightActionKind(value: unknown): NightActionKind | null {
  if (typeof value !== "string") {
    return null;
  }
  switch (value) {
    case "fortune":
    case "guard":
    case "attack":
      return value;
    default:
      return null;
  }
}

function parseRoleComposition(
  raw: unknown,
): ValidationResult<Readonly<Record<RoleId, number>>> {
  if (!isPlainObject(raw)) {
    return validationError("roleComposition must be an object");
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
      return validationError(
        `roleComposition.${role} must be a non-negative integer`,
      );
    }
    counts[role] = val;
  }
  const compositionError = validateRoleComposition(counts);
  if (compositionError !== null) {
    return { ok: false, error: compositionError };
  }
  return { ok: true, value: counts };
}

export function parseCreateVillageBody(
  raw: unknown,
): ValidationResult<CreateVillageBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }

  const clientActionIdResult = parseRequiredClientActionId(raw);
  if (!clientActionIdResult.ok) {
    return clientActionIdResult;
  }

  let villageId: VillageId | undefined;
  if (raw.villageId !== undefined) {
    if (typeof raw.villageId !== "string") {
      return validationError("villageId must be a string");
    }
    const parsedVillageId = parseVillageId(raw.villageId);
    if (parsedVillageId === null) {
      return validationError("villageId is invalid");
    }
    villageId = parsedVillageId;
  }

  if (typeof raw.name !== "string") {
    return validationError("name must be a string");
  }
  const trimmedName = raw.name.trim();
  if (trimmedName.length < 1 || trimmedName.length > 100) {
    return validationError("name must be between 1 and 100 characters");
  }

  const roleCompositionResult = parseRoleComposition(raw.roleComposition);
  if (!roleCompositionResult.ok) {
    return roleCompositionResult;
  }

  let rngSeed: number | undefined;
  if (raw.rngSeed !== undefined) {
    if (typeof raw.rngSeed !== "number" || !Number.isFinite(raw.rngSeed)) {
      return validationError("rngSeed must be a finite number");
    }
    rngSeed = raw.rngSeed;
  }

  let openVote: boolean | undefined;
  if (raw.openVote !== undefined) {
    if (typeof raw.openVote !== "boolean") {
      return validationError("openVote must be a boolean");
    }
    openVote = raw.openVote;
  }

  let dummyDisplayName: string | undefined;
  if (raw.dummyDisplayName !== undefined) {
    if (typeof raw.dummyDisplayName !== "string") {
      return validationError("dummyDisplayName must be a string");
    }
    const trimmedDummy = raw.dummyDisplayName.trim();
    if (trimmedDummy.length < 1 || trimmedDummy.length > 64) {
      return validationError(
        "dummyDisplayName must be between 1 and 64 characters",
      );
    }
    dummyDisplayName = trimmedDummy;
  }

  const positiveOptionalFields = [
    "dayDurationMs",
    "voteDurationMs",
    "nightDurationMs",
    "epilogueDurationMs",
    "maxSpeechLength",
    "maxDailySpeeches",
  ] as const;
  for (const field of positiveOptionalFields) {
    const val = raw[field];
    if (val !== undefined && !isPositiveSafeInt(val)) {
      return validationError(`${field} must be a positive safe integer`);
    }
  }

  if (
    raw.speechCooldownMs !== undefined &&
    !isNonNegativeSafeInt(raw.speechCooldownMs)
  ) {
    return validationError(
      "speechCooldownMs must be a non-negative safe integer",
    );
  }

  const dayDurationMs = isPositiveSafeInt(raw.dayDurationMs)
    ? raw.dayDurationMs
    : undefined;
  const voteDurationMs = isPositiveSafeInt(raw.voteDurationMs)
    ? raw.voteDurationMs
    : undefined;
  const nightDurationMs = isPositiveSafeInt(raw.nightDurationMs)
    ? raw.nightDurationMs
    : undefined;
  const epilogueDurationMs = isPositiveSafeInt(raw.epilogueDurationMs)
    ? raw.epilogueDurationMs
    : undefined;
  const speechCooldownMs = isNonNegativeSafeInt(raw.speechCooldownMs)
    ? raw.speechCooldownMs
    : undefined;
  const maxSpeechLength = isPositiveSafeInt(raw.maxSpeechLength)
    ? raw.maxSpeechLength
    : undefined;
  const maxDailySpeeches = isPositiveSafeInt(raw.maxDailySpeeches)
    ? raw.maxDailySpeeches
    : undefined;

  return {
    ok: true,
    value: {
      villageId,
      name: trimmedName,
      roleComposition: roleCompositionResult.value,
      rngSeed,
      openVote,
      dummyDisplayName,
      dayDurationMs,
      voteDurationMs,
      nightDurationMs,
      epilogueDurationMs,
      speechCooldownMs,
      maxSpeechLength,
      maxDailySpeeches,
      clientActionId: clientActionIdResult.value,
    },
  };
}

function parseParticipantKind(raw: unknown): ParticipantKind | null {
  if (typeof raw !== "string") {
    return null;
  }
  return PARTICIPANT_KINDS.includes(raw as ParticipantKind)
    ? (raw as ParticipantKind)
    : null;
}

function parseJoinableParticipantKind(
  raw: unknown,
): JoinableParticipantKind | null {
  const parsed = parseParticipantKind(raw);
  if (parsed === null || parsed === "npc") {
    return null;
  }
  return parsed;
}

function resolvePersistedParticipantKind(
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

// undefined は不正値を表す。有効な場合は https URL 文字列かクリア用の null を返す。
function parseAvatarUrlValue(raw: unknown): string | null | undefined {
  if (raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    return undefined;
  }
  if (raw.trim() !== raw || raw.length < 1 || raw.length > 2048) {
    return undefined;
  }
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return undefined;
    }
  }
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.username !== "" ||
      url.password !== ""
    ) {
      return undefined;
    }
  } catch {
    return undefined;
  }
  return raw;
}

export function parseSetAvatarUrlBody(
  raw: unknown,
): ValidationResult<SetAvatarUrlBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  if (raw.avatarUrl === undefined) {
    return validationError("avatarUrl is required");
  }
  const avatarUrl = parseAvatarUrlValue(raw.avatarUrl);
  if (avatarUrl === undefined) {
    return validationError("avatarUrl must be a valid https URL or null");
  }
  return { ok: true, value: { avatarUrl } };
}

export function parseJoinVillageBody(
  raw: unknown,
): ValidationResult<JoinVillageBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }

  const clientActionIdResult = parseRequiredClientActionId(raw);
  if (!clientActionIdResult.ok) {
    return clientActionIdResult;
  }

  if (typeof raw.displayName !== "string") {
    return validationError("displayName must be a string");
  }
  const trimmedDisplayName = raw.displayName.trim();
  if (trimmedDisplayName.length < 1 || trimmedDisplayName.length > 64) {
    return validationError("displayName must be between 1 and 64 characters");
  }

  let participantKind: JoinableParticipantKind = "human";
  if (raw.participantKind !== undefined) {
    const parsedKind = parseJoinableParticipantKind(raw.participantKind);
    if (parsedKind === null) {
      return validationError(
        "participantKind must be one of: human, ai_agent, bot",
      );
    }
    participantKind = parsedKind;
  }

  let hopeRole: RoleId | undefined;
  if (raw.hopeRole !== undefined) {
    const parsedRole = parseRoleId(raw.hopeRole);
    if (parsedRole === null) {
      return validationError("hopeRole is invalid");
    }
    hopeRole = parsedRole;
  }

  let avatarUrl: string | undefined;
  if (raw.avatarUrl !== undefined) {
    const parsedAvatarUrl = parseAvatarUrlValue(raw.avatarUrl);
    if (parsedAvatarUrl === undefined || parsedAvatarUrl === null) {
      return validationError("avatarUrl must be a valid https URL");
    }
    avatarUrl = parsedAvatarUrl;
  }

  let personaId: PersonaId | undefined;
  if (raw.personaId !== undefined) {
    if (typeof raw.personaId !== "string") {
      return validationError("personaId must be a string");
    }
    const parsedPersonaId = parsePersonaId(raw.personaId);
    if (parsedPersonaId === null) {
      return validationError("personaId is invalid");
    }
    personaId = parsedPersonaId;
  }

  return {
    ok: true,
    value: {
      displayName: trimmedDisplayName,
      participantKind,
      hopeRole,
      personaId,
      avatarUrl,
      clientActionId: clientActionIdResult.value,
    },
  };
}

export function parseLeaveBody(
  raw: unknown,
): ValidationResult<LeaveVillageBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  const clientActionIdResult = parseRequiredClientActionId(raw);
  if (!clientActionIdResult.ok) {
    return clientActionIdResult;
  }
  return {
    ok: true,
    value: {
      clientActionId: clientActionIdResult.value,
    },
  };
}

export function parseStartBody(
  raw: unknown,
): ValidationResult<StartVillageBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  const clientActionIdResult = parseRequiredClientActionId(raw);
  if (!clientActionIdResult.ok) {
    return clientActionIdResult;
  }
  return {
    ok: true,
    value: {
      clientActionId: clientActionIdResult.value,
    },
  };
}

export function parseUpdateVillageSettingsBody(
  raw: unknown,
): ValidationResult<UpdateVillageSettingsBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  const clientActionIdResult = parseRequiredClientActionId(raw);
  if (!clientActionIdResult.ok) {
    return clientActionIdResult;
  }

  const parseOptionalDuration = (
    field: "dayDurationMs" | "voteDurationMs" | "nightDurationMs",
  ): ValidationResult<number | undefined> => {
    const val = raw[field];
    if (val === undefined) {
      return { ok: true, value: undefined };
    }
    if (!isPositiveSafeInt(val)) {
      return validationError(`${field} must be a positive safe integer`);
    }
    return { ok: true, value: val };
  };

  const dayDurationResult = parseOptionalDuration("dayDurationMs");
  if (!dayDurationResult.ok) {
    return dayDurationResult;
  }
  const voteDurationResult = parseOptionalDuration("voteDurationMs");
  if (!voteDurationResult.ok) {
    return voteDurationResult;
  }
  const nightDurationResult = parseOptionalDuration("nightDurationMs");
  if (!nightDurationResult.ok) {
    return nightDurationResult;
  }

  let openVote: boolean | undefined;
  if (raw.openVote !== undefined) {
    if (typeof raw.openVote !== "boolean") {
      return validationError("openVote must be a boolean");
    }
    openVote = raw.openVote;
  }

  let roleComposition: Readonly<Record<RoleId, number>> | undefined;
  if (raw.roleComposition !== undefined) {
    const compositionResult = parseRoleComposition(raw.roleComposition);
    if (!compositionResult.ok) {
      return compositionResult;
    }
    roleComposition = compositionResult.value;
  }

  if (
    dayDurationResult.value === undefined &&
    voteDurationResult.value === undefined &&
    nightDurationResult.value === undefined &&
    openVote === undefined &&
    roleComposition === undefined
  ) {
    return validationError("At least one village setting must be provided");
  }

  return {
    ok: true,
    value: {
      clientActionId: clientActionIdResult.value,
      dayDurationMs: dayDurationResult.value,
      voteDurationMs: voteDurationResult.value,
      nightDurationMs: nightDurationResult.value,
      openVote,
      roleComposition,
    },
  };
}

export function parseSpeechBody(
  raw: unknown,
): ValidationResult<PostSpeechBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  const clientActionIdResult = parseRequiredClientActionId(raw);
  if (!clientActionIdResult.ok) {
    return clientActionIdResult;
  }

  const channel = parseSpeechChannel(raw.channel);
  if (channel === null) {
    return validationError("channel must be public, wolf, monologue, or grave");
  }

  if (typeof raw.content !== "string") {
    return validationError("content must be a string");
  }
  if (raw.content.trim().length === 0) {
    return validationError("content must not be empty");
  }

  let replyToSeq: EventSeq | undefined;
  if (raw.replyToSeq !== undefined) {
    if (typeof raw.replyToSeq !== "number") {
      return validationError("replyToSeq must be a positive integer");
    }
    const parsedSeq = parseEventSeq(raw.replyToSeq);
    if (parsedSeq === null) {
      return validationError("replyToSeq must be a positive integer");
    }
    replyToSeq = parsedSeq;
  }

  return {
    ok: true,
    value: {
      channel,
      content: raw.content,
      replyToSeq,
      clientActionId: clientActionIdResult.value,
    },
  };
}

export function parseVoteBody(raw: unknown): ValidationResult<CastVoteBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  const clientActionIdResult = parseRequiredClientActionId(raw);
  if (!clientActionIdResult.ok) {
    return clientActionIdResult;
  }

  if (typeof raw.targetPlayerId !== "string") {
    return validationError("targetPlayerId must be a string");
  }
  const targetPlayerId = parsePlayerId(raw.targetPlayerId);
  if (targetPlayerId === null) {
    return validationError("targetPlayerId is invalid");
  }

  return {
    ok: true,
    value: {
      targetPlayerId,
      clientActionId: clientActionIdResult.value,
    },
  };
}

export function parseNightActionBody(
  raw: unknown,
): ValidationResult<SubmitNightActionBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  const clientActionIdResult = parseRequiredClientActionId(raw);
  if (!clientActionIdResult.ok) {
    return clientActionIdResult;
  }

  const actionKind = parseNightActionKind(raw.actionKind);
  if (actionKind === null) {
    return validationError("actionKind must be fortune, guard, or attack");
  }

  if (typeof raw.targetPlayerId !== "string") {
    return validationError("targetPlayerId must be a string");
  }
  const targetPlayerId = parsePlayerId(raw.targetPlayerId);
  if (targetPlayerId === null) {
    return validationError("targetPlayerId is invalid");
  }

  return {
    ok: true,
    value: {
      actionKind,
      targetPlayerId,
      clientActionId: clientActionIdResult.value,
    },
  };
}

export function parseSavePersonaBody(
  raw: unknown,
): ValidationResult<SavePersonaBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  const clientActionIdResult = parseRequiredClientActionId(raw);
  if (!clientActionIdResult.ok) {
    return clientActionIdResult;
  }

  if (raw.setAsActive !== undefined && typeof raw.setAsActive !== "boolean") {
    return validationError("setAsActive must be a boolean");
  }

  const personaResult = parsePersonaDocument(raw.persona);
  if (!personaResult.ok) {
    return validationError("Invalid persona document", {
      errors: personaResult.errors,
    });
  }

  if (personaResult.value.id === VANILLA_PERSONA_ID) {
    return validationError(
      `Persona id "${VANILLA_PERSONA_ID}" is reserved by system`,
    );
  }

  return {
    ok: true,
    value: {
      persona: personaResult.value,
      setAsActive: raw.setAsActive ?? false,
      clientActionId: clientActionIdResult.value,
    },
  };
}

export function parseStoredPersonaDocument(
  rawJson: unknown,
): PersonaDocument | null {
  if (typeof rawJson !== "string") {
    return null;
  }
  try {
    const parsed = parsePersonaDocument(parseJsonUnknown(rawJson));
    return parsed.ok ? parsed.value : null;
  } catch {
    return null;
  }
}

export function parseAfterSeqQuery(
  raw: string | null,
): ValidationResult<number> {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: 0 };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return validationError("afterSeq must be a non-negative integer");
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return validationError("afterSeq must be a non-negative safe integer");
  }
  return { ok: true, value: parsed };
}

export const MAX_EVENTS_LIMIT = 500;

export function parseEventsLimitQuery(
  raw: string | null,
): ValidationResult<number> {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: 50 };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return validationError("limit must be a positive integer");
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return validationError("limit must be at least 1");
  }
  return { ok: true, value: Math.min(parsed, MAX_EVENTS_LIMIT) };
}

export function parseVillageStatusQuery(
  raw: string | null,
): ValidationResult<VillageStatus | null> {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: null };
  }
  const trimmed = raw.trim();
  switch (trimmed) {
    case "recruiting":
    case "playing":
    case "epilogue":
    case "archived":
    case "abandoned":
      return { ok: true, value: trimmed };
    default:
      return validationError("status is invalid");
  }
}

export function parseVillageStatusListQuery(
  raw: string | null,
): ValidationResult<readonly VillageStatus[] | null> {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: null };
  }
  const tokens = raw
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  const statuses: VillageStatus[] = [];
  for (const token of tokens) {
    switch (token) {
      case "recruiting":
      case "playing":
      case "epilogue":
      case "archived":
      case "abandoned":
        if (!statuses.includes(token)) {
          statuses.push(token);
        }
        break;
      default:
        return validationError("status is invalid");
    }
  }
  return { ok: true, value: statuses.length > 0 ? statuses : null };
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

export function parseJsonUnknown(text: string): unknown {
  return JSON.parse(text);
}

export function parseListLimitQuery(
  raw: string | null,
): ValidationResult<number> {
  if (raw === null || raw.trim() === "") {
    return { ok: true, value: 50 };
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return validationError("limit must be a positive integer");
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return validationError("limit must be at least 1");
  }
  return { ok: true, value: Math.min(parsed, 100) };
}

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

function parseCampId(value: unknown): CampId | null {
  switch (value) {
    case "villager":
    case "werewolf":
      return value;
    default:
      return null;
  }
}

function parseSpeciesResult(value: unknown): SpeciesResult | null {
  switch (value) {
    case "human":
    case "werewolf":
      return value;
    default:
      return null;
  }
}

function parseVillageStatusValue(value: unknown): VillageStatus | null {
  switch (value) {
    case "recruiting":
    case "playing":
    case "epilogue":
    case "archived":
    case "abandoned":
      return value;
    default:
      return null;
  }
}

function parseGamePhase(value: unknown): GamePhase | null {
  switch (value) {
    case "night":
    case "day":
    case "vote":
      return value;
    default:
      return null;
  }
}

function parseEventPhase(value: unknown): EventPhase | null {
  switch (value) {
    case "night":
    case "day":
    case "vote":
    case "recruiting":
    case "epilogue":
      return value;
    default:
      return null;
  }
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

function parsePlayerIdArray(raw: unknown): readonly PlayerId[] | null {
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

function parseRawRoleComposition(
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

function parseVoteCountsAndBallots(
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

function parseVillageConfig(raw: unknown): VillageConfig | null {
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

function parsePlayerState(raw: unknown): PlayerState | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.playerId !== "string" ||
    typeof raw.displayName !== "string" ||
    typeof raw.isDummy !== "boolean" ||
    typeof raw.alive !== "boolean" ||
    !isNonNegativeSafeInt(raw.dailySpeechCount)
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
  if (
    raw.lastSpeechAtMs !== null &&
    (typeof raw.lastSpeechAtMs !== "number" ||
      !Number.isFinite(raw.lastSpeechAtMs))
  ) {
    return null;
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
    dailySpeechCount: raw.dailySpeechCount,
    lastSpeechAtMs: raw.lastSpeechAtMs,
  };
}

function parseDailyHistoryArray(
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

  let votes: Record<PlayerId, PlayerId> = {};
  for (const [k, v] of Object.entries(raw.votes)) {
    if (typeof v !== "string") {
      return null;
    }
    const voter = parsePlayerId(k);
    const target = parsePlayerId(v);
    if (voter === null || target === null) {
      return null;
    }
    votes = { ...votes, [voter]: target };
  }

  let nightActions: Record<PlayerId, SubmittedNightAction> = {};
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
    nightActions = {
      ...nightActions,
      [actor]: { actionKind, targetPlayerId },
    };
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

function parseArchivePlayerSummary(raw: unknown): ArchivePlayerSummary | null {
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

export function parseArchiveSummary(raw: unknown): ArchiveSummary | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.villageId !== "string" ||
    typeof raw.creatorUserId !== "string" ||
    !isNonNegativeSafeInt(raw.dayNumber) ||
    !isNonNegativeSafeInt(raw.eventCount) ||
    !isNonNegativeSafeInt(raw.lastSeq) ||
    typeof raw.createdAt !== "string" ||
    typeof raw.archivedAt !== "string" ||
    !Array.isArray(raw.players)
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
  let winner: CampId | null = null;
  if (raw.winner !== null) {
    winner = parseCampId(raw.winner);
    if (winner === null) {
      return null;
    }
  }
  if (raw.winReason !== null && typeof raw.winReason !== "string") {
    return null;
  }
  if (raw.startedAt !== null && typeof raw.startedAt !== "string") {
    return null;
  }
  if (raw.endedAt !== null && typeof raw.endedAt !== "string") {
    return null;
  }
  const players: ArchivePlayerSummary[] = [];
  for (const item of raw.players) {
    const parsed = parseArchivePlayerSummary(item);
    if (parsed === null) {
      return null;
    }
    players.push(parsed);
  }
  return {
    villageId,
    creatorUserId,
    config,
    status,
    phase,
    dayNumber: raw.dayNumber,
    winner,
    winReason: raw.winReason,
    players,
    dailyHistory,
    eventCount: raw.eventCount,
    lastSeq: raw.lastSeq,
    createdAt: raw.createdAt,
    startedAt: raw.startedAt,
    endedAt: raw.endedAt,
    archivedAt: raw.archivedAt,
  };
}

export function parseEventsJsonl(
  text: string,
): readonly GameEventEnvelope[] | null {
  const lines = text.split("\n");
  const events: GameEventEnvelope[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const parsed = parseGameEventEnvelope(parseJsonUnknown(trimmed));
    if (parsed === null) {
      return null;
    }
    events.push(parsed);
  }
  return events;
}

export function parseCreateApiTokenBody(
  raw: unknown,
): ValidationResult<CreateApiTokenBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  if (typeof raw.name !== "string") {
    return validationError("name must be a non-empty string");
  }
  const trimmed = raw.name.trim();
  if (trimmed.length === 0 || trimmed.length > 64) {
    return validationError("name must be between 1 and 64 characters");
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return validationError("name must not contain control characters");
    }
  }
  let defaultPersonaId: PersonaId | undefined;
  if (raw.defaultPersonaId !== undefined && raw.defaultPersonaId !== null) {
    if (typeof raw.defaultPersonaId !== "string") {
      return validationError("defaultPersonaId must be a string");
    }
    const parsed = parsePersonaId(raw.defaultPersonaId);
    if (parsed === null) {
      return validationError("defaultPersonaId is invalid");
    }
    defaultPersonaId = parsed;
  }
  return {
    ok: true,
    value: {
      name: trimmed,
      ...(defaultPersonaId !== undefined ? { defaultPersonaId } : {}),
    },
  };
}

export function parseCreateDeviceCodeBody(
  raw: unknown,
): ValidationResult<CreateDeviceCodeBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  const rawName = raw.tokenName;
  if (typeof rawName !== "string") {
    return validationError("tokenName must be a non-empty string");
  }
  const trimmed = rawName.trim();
  if (trimmed.length === 0 || trimmed.length > 64) {
    return validationError("tokenName must be between 1 and 64 characters");
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return validationError("tokenName must not contain control characters");
    }
  }
  let defaultPersonaId: PersonaId | undefined;
  if (raw.defaultPersonaId !== undefined && raw.defaultPersonaId !== null) {
    if (typeof raw.defaultPersonaId !== "string") {
      return validationError("defaultPersonaId must be a string");
    }
    const parsed = parsePersonaId(raw.defaultPersonaId);
    if (parsed === null) {
      return validationError("defaultPersonaId is invalid");
    }
    defaultPersonaId = parsed;
  }
  return {
    ok: true,
    value: {
      tokenName: trimmed,
      ...(defaultPersonaId !== undefined ? { defaultPersonaId } : {}),
    },
  };
}

export function parseExchangeDeviceCodeBody(
  raw: unknown,
): ValidationResult<ExchangeDeviceCodeBody> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  if (typeof raw.code !== "string" || raw.code.trim().length === 0) {
    return validationError("code must be a non-empty string");
  }
  return {
    ok: true,
    value: {
      code: raw.code.trim(),
    },
  };
}

export function reconstructStateFromArchive(
  summary: ArchiveSummary,
  events: readonly GameEventEnvelope[],
): VillageState {
  const players: PlayerState[] = summary.players.map((p) => ({
    playerId: p.playerId,
    userId: p.userId,
    personaId: p.personaId,
    displayName: p.displayName,
    participantKind: p.participantKind,
    isDummy: p.isDummy,
    alive: p.alive,
    role: p.role,
    hopeRole: p.hopeRole,
    dailySpeechCount: 0,
    lastSpeechAtMs: null,
  }));
  return {
    villageId: summary.villageId,
    creatorUserId: summary.creatorUserId,
    config: summary.config,
    status: summary.status,
    phase: summary.phase,
    dayNumber: summary.dayNumber,
    phaseEndsAtMs: null,
    rngState: 0,
    nextSeq: summary.lastSeq + 1,
    nextPlayerIndex: players.length,
    players,
    votes: {},
    nightActions: {},
    dailyHistory: summary.dailyHistory,
    events,
    processedActions: {},
  };
}
