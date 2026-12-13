import {
  type ClientActionId,
  type EventSeq,
  type JoinableParticipantKind,
  type NightActionKind,
  type PersonaId,
  type PlayerId,
  parseClientActionId,
  parseEventSeq,
  parsePersonaId,
  parsePlayerId,
  parseVillageId,
  ROLE_IDS,
  type RoleId,
  type SpeechChannel,
  type VillageId,
  type VillageStatus,
  validateRoleComposition,
} from "@molf/engine";
import {
  type PersonaDocument,
  parsePersonaDocument,
  VANILLA_PERSONA_ID,
} from "@molf/persona";
import {
  isNonNegativeSafeInt,
  isPlainObject,
  isPositiveSafeInt,
  MAX_EVENTS_LIMIT,
  parseBoundedLimitQuery,
  parseJsonUnknown,
  parseNightActionKind,
  parseParticipantKind,
  parseRoleId,
  parseSpeechChannel,
  parseVillageStatusValue,
  type ValidationResult,
  validationError,
} from "./common";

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

export interface SystemMessageInput {
  readonly scope: "all" | "village";
  readonly villageId: VillageId | null;
  readonly title: string;
  readonly body: string;
  readonly expiresAt: string | null;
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

function parseClientActionOnlyBody(
  raw: unknown,
): ValidationResult<{ readonly clientActionId: ClientActionId }> {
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

function parseJoinableParticipantKind(
  raw: unknown,
): JoinableParticipantKind | null {
  const parsed = parseParticipantKind(raw);
  if (parsed === null || parsed === "npc") {
    return null;
  }
  return parsed;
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

function parseTokenIssuanceFields(
  raw: unknown,
  nameField: "name" | "tokenName",
): ValidationResult<{
  readonly name: string;
  readonly defaultPersonaId?: PersonaId | undefined;
}> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be a JSON object");
  }
  const rawName = raw[nameField];
  if (typeof rawName !== "string") {
    return validationError(`${nameField} must be a non-empty string`);
  }
  const trimmed = rawName.trim();
  if (trimmed.length === 0 || trimmed.length > 64) {
    return validationError(`${nameField} must be between 1 and 64 characters`);
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return validationError(
        `${nameField} must not contain control characters`,
      );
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
  return parseClientActionOnlyBody(raw);
}

export function parseStartBody(
  raw: unknown,
): ValidationResult<StartVillageBody> {
  return parseClientActionOnlyBody(raw);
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

export function parseEventsLimitQuery(
  raw: string | null,
): ValidationResult<number> {
  return parseBoundedLimitQuery(raw, MAX_EVENTS_LIMIT);
}

export function parseListLimitQuery(
  raw: string | null,
): ValidationResult<number> {
  return parseBoundedLimitQuery(raw, 100);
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
    const parsed = parseVillageStatusValue(token);
    if (parsed === null) {
      return validationError("status is invalid");
    }
    if (!statuses.includes(parsed)) {
      statuses.push(parsed);
    }
  }
  return { ok: true, value: statuses.length > 0 ? statuses : null };
}

export function parseCreateApiTokenBody(
  raw: unknown,
): ValidationResult<CreateApiTokenBody> {
  return parseTokenIssuanceFields(raw, "name");
}

export function parseCreateDeviceCodeBody(
  raw: unknown,
): ValidationResult<CreateDeviceCodeBody> {
  const parsed = parseTokenIssuanceFields(raw, "tokenName");
  if (!parsed.ok) {
    return parsed;
  }
  return {
    ok: true,
    value: {
      tokenName: parsed.value.name,
      ...(parsed.value.defaultPersonaId !== undefined
        ? { defaultPersonaId: parsed.value.defaultPersonaId }
        : {}),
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

export function parseSystemMessageInput(
  raw: unknown,
  nowMs: number = Date.now(),
): ValidationResult<SystemMessageInput> {
  if (!isPlainObject(raw)) {
    return validationError("Request body must be an object");
  }
  const scope = raw.scope;
  if (scope !== "all" && scope !== "village") {
    return validationError("scope must be 'all' or 'village'");
  }
  if (
    typeof raw.title !== "string" ||
    raw.title.length === 0 ||
    raw.title.length > 200
  ) {
    return validationError(
      "title must be a non-empty string of at most 200 characters",
    );
  }
  if (
    typeof raw.body !== "string" ||
    raw.body.length === 0 ||
    raw.body.length > 4000
  ) {
    return validationError(
      "body must be a non-empty string of at most 4000 characters",
    );
  }
  let villageId: VillageId | null = null;
  if (scope === "village") {
    if (typeof raw.villageId !== "string") {
      return validationError("villageId is required for village scope");
    }
    villageId = parseVillageId(raw.villageId);
    if (villageId === null) {
      return validationError("Invalid villageId");
    }
  }
  let expiresAt: string | null = null;
  if (raw.expiresAt !== undefined && raw.expiresAt !== null) {
    if (typeof raw.expiresAt !== "string") {
      return validationError("expiresAt must be an ISO string or null");
    }
    const expiresMs = Date.parse(raw.expiresAt);
    if (Number.isNaN(expiresMs)) {
      return validationError("Invalid expiresAt");
    }
    if (expiresMs <= nowMs) {
      return validationError("expiresAt must be in the future");
    }
    expiresAt = raw.expiresAt;
  }
  return {
    ok: true,
    value: { scope, villageId, title: raw.title, body: raw.body, expiresAt },
  };
}
